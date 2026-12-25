/**
 * What a failed deployment does to the deployment state, and when it rolls back
 */

import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { deployWorkflow } from './deploy';
import { ContainerDeployment } from '../utils/container-deployment';
import { DependencyChecker } from '../utils/dependency-checker';
import { DeploymentStateManager } from '../utils/deployment-state';
import { FailureHandler } from '../utils/failure-handler';
import { ConfigTransfer } from '../utils/config-transfer';
import { ConfigValidator } from '../utils/config-validator';
import { SSHClient } from '../utils/ssh-client';
import { buildAllImages } from '../utils/image-builder';
import type { DeploymentOptions } from '../types/deployment';

jest.mock('fs/promises', () => ({
  ...jest.requireActual('fs/promises'),
  access: jest.fn().mockResolvedValue(undefined),
  writeFile: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../utils/ssh-client');
jest.mock('../utils/image-builder');
jest.mock('../utils/image-transfer');
jest.mock('../utils/config-transfer');
jest.mock('../utils/config-validator');
jest.mock('../utils/container-deployment');
jest.mock('../utils/dependency-checker');
jest.mock('../utils/failure-handler');
jest.mock('../utils/compose-command-detector', () => ({
  detectComposeCommand: jest.fn().mockResolvedValue({ command: 'docker compose', isFinch: false }),
  ensureFinchVMReady: jest.fn(),
}));
jest.mock('../utils/deployment-paths', () => ({
  ...jest.requireActual('../utils/deployment-paths'),
  detectDeploymentPaths: jest.fn().mockImplementation(async () =>
    jest.requireActual('../utils/deployment-paths').getDeploymentPaths({ isMacOS: false })),
}));

describe('A failed deployment', () => {
  let stateDir: string;
  let state: DeploymentStateManager;
  let options: DeploymentOptions;
  const handleFailure = jest.mocked(FailureHandler.prototype.handleFailure);

  beforeEach(async () => {
    jest.clearAllMocks();
    stateDir = mkdtempSync(path.join(tmpdir(), 'deploy-failure-'));
    state = new DeploymentStateManager(stateDir);
    options = {
      targetHost: 'host',
      buildOptions: { buildMode: 'local', verbose: false, contextPath: '/nowhere' },
      config: {
        network: { httpPort: 80, httpsPort: 443, enableHttps: false },
        volumes: { dataPath: '/data', socketPath: '/socket' },
      } as DeploymentOptions['config'],
      rollback: false,
      stateFilePath: stateDir,
    };
    for (const version of ['1', '2']) {
      const images = { frontend: `f:${version}`, backend: `b:${version}`, database: `d:${version}` };
      await state.saveCurrentState(state.createDeploymentState(version, 'host', images, options.config));
      await state.updateStatus('active');
    }

    jest.mocked(SSHClient.prototype.verifyConnection).mockResolvedValue(true);
    jest.mocked(SSHClient.prototype.isConnected).mockReturnValue(true);
    jest.mocked(DependencyChecker.prototype.checkAllDependencies).mockResolvedValue({ allDependenciesMet: true } as never);
    jest.mocked(ConfigValidator.validateConfiguration).mockReturnValue({ valid: true, errors: [], warnings: [] } as never);
    jest.mocked(ConfigTransfer.prototype.transferConfiguration).mockResolvedValue({ success: true, errors: [] } as never);
    jest.mocked(buildAllImages).mockResolvedValue([] as never);
    handleFailure.mockResolvedValue({ success: true } as never);
  });

  afterEach(() => rmSync(stateDir, { recursive: true, force: true }));

  it('leaves the running version alone when it fails before replacing anything', async () => {
    jest.mocked(buildAllImages).mockRejectedValue(new Error('Build failed'));

    const result = await deployWorkflow(options);

    expect(result.error).toBe('Build failed');
    expect(handleFailure).not.toHaveBeenCalled();
    const { current, previous } = await state.getDeploymentHistory();
    expect([current?.version, current?.status, previous?.version]).toEqual(['2', 'active', '1']);
  });

  it('is marked as failed, and returns to the version that was running', async () => {
    jest.mocked(ContainerDeployment.prototype.deployContainers).mockResolvedValue({
      success: false, containers: [], logs: [], error: 'Compose up failed',
    });
    let failed: string | undefined;
    handleFailure.mockImplementation(async () => {
      failed = (await state.loadCurrentState())?.status;
      const target = (await state.loadPreviousState())!;
      await state.saveCurrentState({ ...target, status: 'active' });
      return { success: true } as never;
    });

    const result = await deployWorkflow(options);

    expect(result.success).toBe(false);
    expect(failed).toBe('failed');
    const { current, previous } = await state.getDeploymentHistory();
    expect([current?.version, current?.status, previous?.version]).toEqual(['2', 'active', '2']);
  });
});
