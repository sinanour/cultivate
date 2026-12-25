/**
 * Rollback Executor Module
 * 
 * Implements rollback functionality to restore previous deployment.
 * Restores previous Docker images, configuration files, and restarts containers.
 * 
 * Requirements: 14.2, 14.4
 */

import { DeploymentStateManager } from './deployment-state.js';
import { SSHClient } from './ssh-client.js';
import { ImageTransfer } from './image-transfer.js';
import { ConfigTransfer } from './config-transfer.js';
import { ContainerDeployment } from './container-deployment.js';
import { HealthCheck } from './health-check.js';
import { createLogger } from './logger.js';
import { generateComposeFile } from './compose-file.js';
import { getComposeVolumePaths, type DeploymentPathStrategy } from './deployment-paths.js';
import { DeploymentConfiguration, DeploymentState } from '../types/deployment.js';

const logger = createLogger();

/**
 * Rollback options
 */
export interface RollbackOptions {
  /** Target host for rollback */
  targetHost: string;

  /** SSH configuration */
  sshConfig: {
    username: string;
    privateKeyPath?: string;
    port?: number;
    timeout?: number;
  };

  /** Path to deployment state directory */
  stateDir?: string;

  /** Where the deployment is on the target host: the same paths it was deployed to */
  deploymentPaths: DeploymentPathStrategy;

  /** Deployment configuration, for ports and certificates */
  config: Pick<DeploymentConfiguration, 'network' | 'volumes'>;

  /** Whether to verify rollback with health checks */
  verifyHealth?: boolean;
}

/**
 * Rollback result
 */
export interface RollbackResult {
  /** Whether rollback succeeded */
  success: boolean;

  /** Previous deployment state that was restored */
  restoredState?: DeploymentState;

  /** Error message if rollback failed */
  error?: string;

  /** Diagnostic logs */
  logs: string[];
}

/**
 * Rollback Executor
 * Handles rollback operations to restore previous deployment
 */
export class RollbackExecutor {
  private stateManager: DeploymentStateManager;
  private sshClient: SSHClient;
  private configTransfer: ConfigTransfer;
  private containerDeployment: ContainerDeployment;
  private healthCheck: HealthCheck;
  private logs: string[] = [];

  constructor(
    stateManager: DeploymentStateManager,
    sshClient: SSHClient,
    _imageTransfer: ImageTransfer,
    configTransfer: ConfigTransfer,
    containerDeployment: ContainerDeployment,
    healthCheck: HealthCheck
  ) {
    this.stateManager = stateManager;
    this.sshClient = sshClient;
    // imageTransfer is passed for dependency injection but not used directly
    // It may be used in future enhancements
    this.configTransfer = configTransfer;
    this.containerDeployment = containerDeployment;
    this.healthCheck = healthCheck;
  }

  /**
   * Execute rollback to previous deployment
   * 
   * @param options - Rollback options
   * @returns Rollback result
   */
  async executeRollback(options: RollbackOptions): Promise<RollbackResult> {
    this.logs = [];
    this.log('Starting rollback operation');

    try {
      // Check if previous deployment exists
      const hasPrevious = await this.stateManager.hasPreviousState();
      if (!hasPrevious) {
        const error = 'No previous deployment state found for rollback';
        this.log(error, 'error');
        return {
          success: false,
          error,
          logs: this.logs
        };
      }

      // Load previous deployment state
      const previousState = await this.stateManager.loadPreviousState();
      if (!previousState) {
        const error = 'Failed to load previous deployment state';
        this.log(error, 'error');
        return {
          success: false,
          error,
          logs: this.logs
        };
      }

      const currentState = await this.stateManager.loadCurrentState();
      if (currentState?.version === previousState.version) {
        throw new Error(`No earlier version than ${previousState.version} is known, which is already deployed`);
      }

      this.log(`Rolling back to version: ${previousState.version}`);

      // Connect to target host
      await this.sshClient.connect();
      this.log('Connected to target host');

      // Make sure that the database will find its data
      await this.checkHostDirectories(options.deploymentPaths);

      // Stop current containers
      await this.stopContainers(options.deploymentPaths.configPath);

      // Restore previous Docker images
      await this.restoreImages(previousState);

      // Restore previous configuration
      await this.restoreConfiguration(previousState, options);

      // Start containers with previous versions
      await this.startContainers(options.deploymentPaths.configPath);

      // Verify rollback if requested
      if (options.verifyHealth !== false) {
        await this.verifyRollback(options.deploymentPaths.configPath);
      }

      // Update deployment state
      previousState.status = 'active';
      previousState.timestamp = new Date();
      await this.stateManager.saveCurrentState(previousState);

      this.log('Rollback completed successfully');

      return {
        success: true,
        restoredState: previousState,
        logs: this.logs
      };
    } catch (error) {
      const errorMessage = `Rollback failed: ${error}`;
      this.log(errorMessage, 'error');
      logger.error(errorMessage);

      return {
        success: false,
        error: errorMessage,
        logs: this.logs
      };
    } finally {
      await this.sshClient.disconnect();
    }
  }

  /**
   * Check the host directories that the containers mount.
   * Without its data directory, the database would start empty as if nothing were wrong.
   */
  private async checkHostDirectories(deploymentPaths: DeploymentPathStrategy): Promise<void> {
    const { dbData, dbBackups } = getComposeVolumePaths(deploymentPaths);

    const result = await this.sshClient.executeCommand(`test -d "${dbData}"`);
    if (result.exitCode !== 0) {
      throw new Error(`The database directory ${dbData} was not found on the target host`);
    }

    // Missing if every deployment so far was from before backups
    await this.configTransfer.ensureRemoteDirectory(dbBackups);
  }

  /**
   * Stop current containers
   */
  private async stopContainers(workingDirectory: string): Promise<void> {
    try {
      this.log('Stopping current containers');
      await this.containerDeployment.stopContainers(workingDirectory);
      this.log('Containers stopped successfully');
    } catch (error) {
      this.log(`Warning: Failed to stop containers: ${error}`, 'warn');
      // Continue with rollback even if stop fails
    }
  }

  /**
   * Restore previous Docker images
   * 
   * @param previousState - Previous deployment state
   */
  private async restoreImages(previousState: DeploymentState): Promise<void> {
    this.log('Restoring previous Docker images');

    const { imageVersions } = previousState;

    // Check if images exist on target host
    const imagesExist = await this.checkImagesExist(imageVersions);

    if (!imagesExist) {
      this.log('Previous images not found on target host, attempting to restore from backup');
      // In a production system, you might restore from a registry or backup
      // For now, we'll assume images are tagged and available
      throw new Error('Previous Docker images not available for rollback');
    }

    this.log(`Restored images: frontend=${imageVersions.frontend}, backend=${imageVersions.backend}, database=${imageVersions.database}`);
  }

  /**
   * Detect container runtime on remote host
   */
  private async detectRemoteRuntime(): Promise<string> {
    // Try finch first (for macOS) with multiple paths
    const finchPaths = [
      'finch',
      '/usr/local/bin/finch',
      '/opt/homebrew/bin/finch',
      '$HOME/.finch/bin/finch',
    ];

    for (const finchPath of finchPaths) {
      const result = await this.sshClient.executeCommand(`command -v ${finchPath} || ${finchPath} --version`);
      if (result.exitCode === 0) {
        this.log(`Detected Finch on remote host at: ${finchPath}`, 'info');
        return finchPath;
      }
    }

    // Fall back to docker
    this.log('Detected Docker on remote host', 'info');
    return 'docker';
  }

  /**
   * Check if Docker images exist on target host
   * 
   * @param imageVersions - Image versions to check
   * @returns True if all images exist
   */
  private async checkImagesExist(imageVersions: {
    frontend: string;
    backend: string;
    database: string;
  }): Promise<boolean> {
    try {
      // Detect remote runtime
      const remoteRuntime = await this.detectRemoteRuntime();
      this.log(`Using remote runtime for image check: ${remoteRuntime}`, 'info');

      const images = [
        imageVersions.frontend,
        imageVersions.backend,
        imageVersions.database
      ];

      for (const image of images) {
        // Try without sudo first
        let command = `${remoteRuntime} images -q ${image}`;
        let result = await this.sshClient.executeCommand(command);

        // If permission denied, try with sudo
        if (result.exitCode !== 0 && result.stderr.includes('permission denied')) {
          this.log(`Container runtime permission denied, retrying with sudo for ${image}`, 'info');
          command = `sudo ${remoteRuntime} images -q ${image}`;
          result = await this.sshClient.executeCommand(command);
        }

        if (!result.stdout.trim()) {
          this.log(`Image not found: ${image}`, 'warn');
          return false;
        }
      }

      return true;
    } catch (error) {
      this.log(`Error checking images: ${error}`, 'error');
      return false;
    }
  }

  /**
   * Restore previous configuration files
   * 
   * @param previousState - Previous deployment state
   * @param options - Rollback options
   */
  private async restoreConfiguration(
    previousState: DeploymentState,
    options: RollbackOptions
  ): Promise<void> {
    this.log('Restoring previous configuration');

    // Generate docker-compose.yml content for previous deployment
    const composeContent = generateComposeFile(
      previousState.imageVersions,
      options.deploymentPaths,
      options.config
    );

    // Write content to a temporary file
    const fs = await import('fs/promises');
    const os = await import('os');
    const path = await import('path');

    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rollback-config-'));
    const tempComposePath = path.join(tempDir, 'docker-compose.yml');

    try {
      await fs.writeFile(tempComposePath, composeContent, 'utf-8');

      const remotePath = path.posix.join(options.deploymentPaths.configPath, 'docker-compose.yml');
      await this.sshClient.uploadFile(tempComposePath, remotePath);

      this.log('Configuration restored successfully');
    } finally {
      // Clean up temp file
      try {
        await fs.rm(tempDir, { recursive: true, force: true });
      } catch (cleanupError) {
        logger.warn(`Failed to clean up temp directory: ${cleanupError}`);
      }
    }
  }

  /**
   * Start containers with previous versions
   */
  private async startContainers(workingDirectory: string): Promise<void> {
    this.log('Starting containers with previous versions');
    const result = await this.containerDeployment.deployContainers({
      composePath: `${workingDirectory}/docker-compose.yml`,
      workingDirectory,
      pullImages: false,
      forceRecreate: true
    });
    if (!result.success) {
      throw new Error(`Container deployment failed: ${result.error}`);
    }
    this.log('Containers started successfully');
  }

  /**
   * Verify rollback success with health checks
   */
  private async verifyRollback(workingDirectory: string): Promise<void> {
    this.log('Verifying rollback with health checks');

    const healthResult = await this.healthCheck.verifyContainerHealth({
      workingDirectory,
      timeout: 300000, // 5 minutes
      maxRetries: 60
    });

    if (!healthResult.allHealthy) {
      const unhealthyContainers = healthResult.containers
        .filter(c => c.status !== 'healthy')
        .map(c => c.containerName);

      throw new Error(`Health check failed for containers: ${unhealthyContainers.join(', ')}`);
    }

    this.log('All health checks passed');
  }

  /**
   * Log message to internal log array and logger
   * 
   * @param message - Log message
   * @param level - Log level
   */
  private log(message: string, level: 'info' | 'warn' | 'error' = 'info'): void {
    this.logs.push(`[${level.toUpperCase()}] ${message}`);
    logger[level](message);
  }
}

/**
 * Create a rollback executor with default dependencies
 * 
 * @param options - Rollback options
 * @returns Configured rollback executor
 */
export async function createRollbackExecutor(
  options: RollbackOptions
): Promise<RollbackExecutor> {
  const stateManager = new DeploymentStateManager(options.stateDir);

  const sshClient = new SSHClient({
    host: options.targetHost,
    port: options.sshConfig.port || 22,
    username: options.sshConfig.username,
    privateKey: options.sshConfig.privateKeyPath,
    timeout: 30000
  });

  const imageTransfer = new ImageTransfer();
  const configTransfer = new ConfigTransfer(sshClient);
  const containerDeployment = new ContainerDeployment(sshClient);
  const healthCheck = new HealthCheck(sshClient);

  return new RollbackExecutor(
    stateManager,
    sshClient,
    imageTransfer,
    configTransfer,
    containerDeployment,
    healthCheck
  );
}
