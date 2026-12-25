/**
 * Main deployment workflow
 * Orchestrates the complete deployment process
 * 
 * Workflow steps:
 * 1. Validate prerequisites
 * 2. Establish SSH connection
 * 3. Check target dependencies
 * 4. Build or transfer images
 * 5. Deploy configuration
 * 6. Start containers
 * 7. Verify deployment
 * 
 * Requirements:
 * - 7.1: Accept target SSH host as required parameter
 * - 10.3: Start containers using Docker Compose
 * - 10.4: Verify all containers start successfully
 */

import type { DeploymentOptions, DeploymentResult, DeploymentState } from '../types/deployment.js';
import { createLogger } from '../utils/logger.js';
import { SSHClient } from '../utils/ssh-client.js';
import { DependencyChecker } from '../utils/dependency-checker.js';
import { DependencyInstaller } from '../utils/dependency-installer.js';
import { buildAllImages } from '../utils/image-builder.js';
import { ImageTransfer, transferAllImages } from '../utils/image-transfer.js';
import { ConfigValidator } from '../utils/config-validator.js';
import { ConfigTransfer } from '../utils/config-transfer.js';
import { ContainerDeployment } from '../utils/container-deployment.js';
import { HealthCheck } from '../utils/health-check.js';
import { DeploymentStateManager } from '../utils/deployment-state.js';
import { FailureDetection } from '../utils/failure-detection.js';
import { DiagnosticCapture } from '../utils/diagnostic-capture.js';
import { RollbackExecutor } from '../utils/rollback-executor.js';
import { FailureHandler } from '../utils/failure-handler.js';
import { detectComposeCommand, ensureFinchVMReady } from '../utils/compose-command-detector.js';
import {
    detectDeploymentPaths,
    validateMacOSPaths,
    logDeploymentPaths,
    type DeploymentPathStrategy
} from '../utils/deployment-paths.js';
import { generateComposeFile } from '../utils/compose-file.js';
import { FinchNetworkConfig, type PortForwardConfig } from '../utils/finch-network-config.js';
import * as path from 'path';
import * as os from 'os';

const logger = createLogger();

/**
 * Execute the deployment workflow
 */
export async function deployWorkflow(
    options: DeploymentOptions
): Promise<DeploymentResult> {
    logger.info('Executing deployment workflow', {
        targetHost: options.targetHost,
        buildMode: options.buildOptions.buildMode
    });

    const logs: string[] = [];
    const log = (message: string) => {
        logs.push(message);
        logger.info(message);
    };

    let sshClient: SSHClient | null = null;
    const stateManager = new DeploymentStateManager(options.stateFilePath);
    // Until then, the containers of the current deployment are untouched
    let stateSaved = false;

    try {
        // Step 1: Validate prerequisites
        log('Step 1: Validating prerequisites...');
        await validatePrerequisites(options);
        log('Prerequisites validated successfully');

        // Step 2: Establish SSH connection
        log('Step 2: Establishing SSH connection...');
        sshClient = await establishSSHConnection(options);
        log(`SSH connection established to ${options.targetHost}`);

        // Step 3: Check and install target dependencies
        log('Step 3: Checking target dependencies...');
        const { composeCommand, deploymentPaths } = await checkAndInstallDependencies(sshClient, options);
        log(`Target dependencies verified. Using compose command: ${composeCommand}`);
        logDeploymentPaths(deploymentPaths);

        // Validate paths for macOS
        const pathValidation = validateMacOSPaths(deploymentPaths);
        if (!pathValidation.valid) {
            throw new Error(pathValidation.error);
        }

        // Step 4: Build or transfer images
        log('Step 4: Building and transferring images...');
        const version = generateVersion();
        const imageVersions = await buildAndTransferImages(
            options,
            sshClient,
            version,
            (message) => log(`  ${message}`)
        );
        log(`Images built and transferred: version ${version}`);

        // Step 5: Deploy configuration
        log('Step 5: Deploying configuration...');
        const config = await deployConfiguration(options, sshClient, version, deploymentPaths);
        log('Configuration deployed successfully');

        // Step 6: Create deployment state
        const state: DeploymentState = stateManager.createDeploymentState(
            version,
            options.targetHost,
            imageVersions,
            config
        );
        await stateManager.saveCurrentState(state);
        stateSaved = true;
        log('Deployment state saved');

        // Step 7: Start containers
        log('Step 7: Starting containers...');
        logger.debug(`Creating ContainerDeployment with compose command: ${composeCommand}`);
        const containerDeployment = new ContainerDeployment(sshClient, composeCommand);
        logger.debug(`ContainerDeployment created, deploying containers...`);
        const deployResult = await containerDeployment.deployContainers({
            composePath: path.join(deploymentPaths.configPath, 'docker-compose.yml'),
            workingDirectory: deploymentPaths.configPath,
            pullImages: false,
            forceRecreate: true
        });

        if (!deployResult.success) {
            throw new Error(`Container deployment failed: ${deployResult.error}`);
        }
        log('Containers started successfully');

        // Step 8: Verify deployment with health checks
        log('Step 8: Verifying deployment...');
        const healthCheck = new HealthCheck(sshClient, composeCommand);
        const healthResult = await healthCheck.verifyContainerHealth({
            workingDirectory: deploymentPaths.configPath,
            timeout: 300000, // 5 minutes
            maxRetries: 60,
            useExponentialBackoff: true
        });

        if (!healthResult.allHealthy) {
            throw new Error(`Health check failed: ${healthResult.error}`);
        }

        // Add health check results to state
        for (const container of healthResult.containers) {
            await stateManager.addHealthCheck({
                service: container.containerName as 'frontend' | 'backend' | 'database',
                status: container.status === 'healthy' ? 'healthy' : 'unhealthy',
                timestamp: new Date(),
                message: container.lastError
            });
        }

        log('All health checks passed');

        // Check for macOS port forwarding configuration
        if (deploymentPaths.targetOS === 'macos') {
            await checkMacOSPortForwarding(sshClient, config, log);
        }

        // Update deployment state to active
        await stateManager.updateStatus('active');
        log('Deployment completed successfully');

        const finalState = await stateManager.loadCurrentState();

        return {
            success: true,
            state: finalState!,
            logs
        };
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.error('Deployment workflow failed', { error: errorMessage });
        log(`ERROR: ${errorMessage}`);

        // Mark this deployment as failed, before a rollback replaces it as the current one
        if (stateSaved) {
            try {
                await stateManager.updateStatus('failed');
            } catch (stateError) {
                logger.warn('Failed to update deployment state', { error: stateError });
            }
        }

        // Handle failure with automatic rollback
        if (stateSaved && sshClient && sshClient.isConnected()) {
            try {
                log('Initiating failure handling and rollback...');
                // Try to get compose command and deployment paths for failure handling
                let composeCmd: string | undefined;
                let depPaths: DeploymentPathStrategy | undefined;
                try {
                    const { composeCommand: cmd, deploymentPaths: paths } = await checkAndInstallDependencies(sshClient, options);
                    composeCmd = cmd;
                    depPaths = paths;
                } catch (depError) {
                    logger.warn('Failed to get deployment info for failure handling, will use defaults');
                }
                await handleDeploymentFailure(sshClient, options, stateManager, composeCmd, depPaths);
                log('Rollback completed');
            } catch (rollbackError) {
                const rollbackMessage = rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
                logger.error('Rollback failed', { error: rollbackMessage });
                log(`Rollback failed: ${rollbackMessage}`);
            }
        }

        const currentState = await stateManager.loadCurrentState();

        return {
            success: false,
            state: currentState || {
                version: 'unknown',
                timestamp: new Date(),
                targetHost: options.targetHost,
                imageVersions: { frontend: 'unknown', backend: 'unknown', database: 'unknown' },
                configurationHash: 'unknown',
                status: 'failed',
                healthChecks: []
            },
            error: errorMessage,
            logs
        };
    } finally {
        // Cleanup: disconnect SSH
        if (sshClient && sshClient.isConnected()) {
            await sshClient.disconnect();
            logger.info('SSH connection closed');
        }
    }
}

/**
 * Validate prerequisites before deployment
 */
async function validatePrerequisites(options: DeploymentOptions): Promise<void> {
    logger.info('Validating prerequisites...');

    // Validate target host is provided
    if (!options.targetHost) {
        throw new Error('Target host is required');
    }

    // Validate build options
    if (!options.buildOptions) {
        throw new Error('Build options are required');
    }

    // Validate context path exists if building locally
    if (options.buildOptions.buildMode === 'local') {
        const contextPath = options.buildOptions.contextPath;
        if (!contextPath) {
            throw new Error('Context path is required for local builds');
        }
    }

    logger.info('Prerequisites validated');
}

/**
 * Establish SSH connection to target host
 */
async function establishSSHConnection(options: DeploymentOptions): Promise<SSHClient> {
    logger.info(`Establishing SSH connection to ${options.targetHost}...`);

    const sshClient = new SSHClient({
        host: options.targetHost,
        port: options.sshConfig?.port || 22,
        username: options.sshConfig?.username || 'root',
        privateKeyPath: options.sshConfig?.privateKeyPath,
        timeout: options.sshConfig?.timeout || 30000
    });

    await sshClient.connect();

    // Verify connection
    const verified = await sshClient.verifyConnection();
    if (!verified) {
        throw new Error('SSH connection verification failed');
    }

    logger.info('SSH connection established and verified');
    return sshClient;
}

/**
 * Check and install dependencies on target host
 * Returns the compose command to use based on detected runtime and deployment paths
 */
async function checkAndInstallDependencies(
    sshClient: SSHClient,
    options: DeploymentOptions
): Promise<{ composeCommand: string; deploymentPaths: DeploymentPathStrategy }> {
    logger.info('Checking target dependencies...');

    // Detect OS first to determine deployment paths
    const deploymentPaths = await detectDeploymentPaths(sshClient, options.sshConfig?.username);

    const dependencyChecker = new DependencyChecker(sshClient);
    const summary = await dependencyChecker.checkAllDependencies();

    if (!summary.allDependenciesMet) {
        // Install missing dependencies
        logger.info('Installing missing dependencies...');
        const installer = new DependencyInstaller(sshClient);

        if (!summary.docker.installed || !summary.docker.meetsMinimum) {
            logger.info('Installing Docker/Finch...');
            const installResult = await installer.installDocker();
            if (!installResult.success) {
                throw new Error(`Failed to install Docker/Finch: ${installResult.error || installResult.message}`);
            }
        }

        if (!summary.dockerCompose.installed || !summary.dockerCompose.meetsMinimum) {
            logger.info('Installing Docker Compose/Finch Compose...');
            const installResult = await installer.installDockerCompose();
            if (!installResult.success) {
                throw new Error(`Failed to install Docker Compose/Finch Compose: ${installResult.error || installResult.message}`);
            }
        }

        // Verify installation
        const verifyResult = await dependencyChecker.checkAllDependencies();
        if (!verifyResult.allDependenciesMet) {
            throw new Error('Failed to install required dependencies');
        }
    }

    logger.info('All dependencies installed successfully');

    // Detect which compose command to use
    const composeResult = await detectComposeCommand(sshClient);

    // If Finch is detected, ensure VM is ready
    if (composeResult.isFinch && composeResult.runtimePath) {
        await ensureFinchVMReady(sshClient, composeResult.runtimePath);
    }

    return { composeCommand: composeResult.command, deploymentPaths };
}

/**
 * Build and transfer Docker images
 */
async function buildAndTransferImages(
    options: DeploymentOptions,
    sshClient: SSHClient,
    version: string,
    onProgress?: (message: string) => void
): Promise<{ frontend: string; backend: string; database: string }> {
    const buildMode = options.buildOptions.buildMode;

    if (buildMode === 'local') {
        logger.info('Building images locally...');

        // Build images locally
        const contextPath = options.buildOptions.contextPath;
        // Dockerfiles are in deployment/dockerfiles/, not at workspace root
        const dockerfilesPath = path.join(contextPath, 'deployment', 'dockerfiles');

        await buildAllImages(version, contextPath, dockerfilesPath, onProgress);

        // Transfer images to remote host
        logger.info('Transferring images to remote host...');
        await transferAllImages(sshClient, version, onProgress);
    } else {
        // Build images on remote host
        logger.info('Building images on remote host...');
        // TODO: Implement remote build in future enhancement
        throw new Error('Remote build mode not yet implemented');
    }

    return imagesOf(version);
}

/**
 * Deploy configuration files to target host
 */
async function deployConfiguration(
    options: DeploymentOptions,
    sshClient: SSHClient,
    version: string,
    deploymentPaths: DeploymentPathStrategy
): Promise<any> {
    logger.info('Deploying configuration...');

    // Use the configuration from options (which should be loaded from deployment/config/.env)
    const config = options.config;

    // Validate configuration
    const validation = ConfigValidator.validateConfiguration(config);
    if (!validation.valid) {
        throw new Error(`Configuration validation failed: ${validation.errors.join(', ')}`);
    }

    // Use the actual .env file from deployment/config/.env
    const localEnvPath = path.resolve(options.buildOptions.contextPath, 'deployment/config/.env');
    const fs = await import('fs/promises');

    // Verify local .env file exists
    try {
        await fs.access(localEnvPath);
        logger.info(`Using local .env file: ${localEnvPath}`);
    } catch (err) {
        throw new Error(`Local .env file not found: ${localEnvPath}. Please create it from deployment/config/.env.example`);
    }

    // Generate docker-compose.yml with OS-appropriate paths and configuration
    const tempDir = os.tmpdir();
    const composePath = path.join(tempDir, 'docker-compose.yml');
    const composeContent = generateDockerComposeFile(version, deploymentPaths, config);
    await fs.writeFile(composePath, composeContent);

    // Transfer configuration files
    const configTransfer = new ConfigTransfer(sshClient);
    // PostgreSQL data must live on the target host filesystem so it survives
    // container recreation and can be backed up independently of the runtime.
    await configTransfer.ensureRemoteDirectory(path.join(deploymentPaths.volumePath, 'db_data'));
    await configTransfer.ensureRemoteDirectory(path.join(deploymentPaths.volumePath, 'db_backups'));

    // Determine local certificate path if HTTPS is enabled
    let localCertPath: string | undefined;
    if (config.network?.enableHttps && config.volumes?.certPath) {
        // The CERT_PATH in .env is relative to deployment/config/ or absolute
        const certPathFromEnv = config.volumes.certPath;

        // Resolve the path relative to the deployment/config directory
        if (path.isAbsolute(certPathFromEnv)) {
            localCertPath = certPathFromEnv;
        } else {
            localCertPath = path.resolve(
                options.buildOptions.contextPath,
                'deployment',
                certPathFromEnv
            );
        }

        logger.info(`Certificate path resolved: ${localCertPath}`);

        // Verify certificates exist locally
        try {
            await fs.access(localCertPath);
            logger.info('Local certificates found, will transfer to remote host');
        } catch (err) {
            logger.warn(`Local certificates not found at ${localCertPath}, skipping certificate transfer`);
            localCertPath = undefined;
        }
    }

    const transferResult = await configTransfer.transferConfiguration({
        composeFilePath: composePath,
        envFilePath: localEnvPath,  // Use actual local .env file
        certPath: localCertPath,    // Transfer certificates if available
        targetDir: deploymentPaths.configPath,
        setPermissions: true
    });

    if (!transferResult.success) {
        throw new Error(`Configuration transfer failed: ${transferResult.errors.join(', ')}`);
    }

    logger.info('Configuration deployed successfully');
    return config;
}

/**
 * Names of the images of a version
 */
function imagesOf(version: string): DeploymentState['imageVersions'] {
    return {
        frontend: `cultivate_frontend:${version}`,
        backend: `cultivate_backend:${version}`,
        database: `cultivate_database:${version}`
    };
}

/**
 * Generate docker-compose.yml content for a version: see generateComposeFile
 */
export function generateDockerComposeFile(
    version: string,
    deploymentPaths: DeploymentPathStrategy,
    config: any
): string {
    return generateComposeFile(imagesOf(version), deploymentPaths, config);
}

/**
 * Handle deployment failure with automatic rollback
 */
async function handleDeploymentFailure(
    sshClient: SSHClient,
    _options: DeploymentOptions,
    stateManager: DeploymentStateManager,
    composeCommand?: string,
    deploymentPaths?: DeploymentPathStrategy
): Promise<void> {
    logger.info('Handling deployment failure...');

    // Detect compose command if not provided
    let finalComposeCommand = composeCommand;
    if (!finalComposeCommand) {
        try {
            const composeResult = await detectComposeCommand(sshClient);
            finalComposeCommand = composeResult.command;
        } catch (error) {
            logger.warn('Failed to detect compose command, using default docker-compose');
            finalComposeCommand = 'docker-compose';
        }
    }

    // Never guess these: with the wrong directories, the database would start empty
    const finalDeploymentPaths = deploymentPaths
        ?? await detectDeploymentPaths(sshClient, _options.sshConfig?.username);

    const containerDeployment = new ContainerDeployment(sshClient, finalComposeCommand);
    const healthCheck = new HealthCheck(sshClient, finalComposeCommand);
    const failureDetection = new FailureDetection(sshClient, containerDeployment, healthCheck);
    const diagnosticCapture = new DiagnosticCapture(sshClient, containerDeployment);
    const imageTransfer = new ImageTransfer();
    const configTransfer = new ConfigTransfer(sshClient);

    const rollbackExecutor = new RollbackExecutor(
        stateManager,
        sshClient,
        imageTransfer,
        configTransfer,
        containerDeployment,
        healthCheck
    );

    const failureHandler = new FailureHandler(
        failureDetection,
        diagnosticCapture,
        rollbackExecutor
    );

    const result = await failureHandler.handleFailure({
        workingDirectory: finalDeploymentPaths.configPath,
        rollbackOptions: {
            targetHost: _options.targetHost,
            sshConfig: {
                username: _options.sshConfig?.username || 'root',
                port: _options.sshConfig?.port || 22,
                privateKeyPath: _options.sshConfig?.privateKeyPath,
                timeout: _options.sshConfig?.timeout || 30000
            },
            deploymentPaths: finalDeploymentPaths,
            config: _options.config,
            verifyHealth: true
        },
        autoRollback: true,
        captureDiagnostics: true,
        verifyRollback: true
    });

    if (!result.success) {
        throw new Error(`Failure handling failed: ${result.error}`);
    }

    logger.info('Deployment failure handled successfully');
}

/**
 * Generate version string for deployment
 */
function generateVersion(): string {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hour = String(now.getHours()).padStart(2, '0');
    const minute = String(now.getMinutes()).padStart(2, '0');
    const second = String(now.getSeconds()).padStart(2, '0');

    return `${year}.${month}.${day}-${hour}${minute}${second}`;
}

/**
 * Check macOS port forwarding configuration and warn if needed
 */
async function checkMacOSPortForwarding(
    sshClient: SSHClient,
    config: any,
    log: (message: string) => void
): Promise<void> {
    logger.info('Checking macOS port forwarding configuration...');

    try {
        const finchNetworkConfig = new FinchNetworkConfig(sshClient);

        // Build port forward configs from deployment config
        const ports: PortForwardConfig[] = [];

        if (config.network?.httpPort) {
            ports.push({
                guestPort: 80,
                hostIP: '0.0.0.0',
                hostPort: config.network.httpPort
            });
        }

        if (config.network?.httpsPort && config.network?.enableHttps) {
            ports.push({
                guestPort: 443,
                hostIP: '0.0.0.0',
                hostPort: config.network.httpsPort
            });
        }

        const result = await finchNetworkConfig.checkPortForwarding(ports);

        if (!result.configured) {
            log('');
            log('⚠️  WARNING: Finch Port Forwarding Not Configured');
            log('');
            log('The application is deployed but may only be accessible on localhost.');
            log('To make it accessible from external machines, configure Lima port forwarding.');
            log('');
            log(finchNetworkConfig.getConfigurationInstructions(ports));
            log('');
        } else {
            log('✓ Finch port forwarding is configured correctly');
        }
    } catch (err) {
        logger.warn(`Failed to check port forwarding: ${err instanceof Error ? err.message : String(err)}`);
        // Don't fail deployment if port forwarding check fails
    }
}
