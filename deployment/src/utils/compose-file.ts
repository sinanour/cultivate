import * as path from 'path';
import type { DeploymentConfiguration, DeploymentState } from '../types/deployment.js';
import type { DeploymentPathStrategy } from './deployment-paths.js';

/**
 * Generate docker-compose.yml content with OS-appropriate paths and configuration
 * 
 * Deployments and rollbacks both use this, so that a rollback finds the same data, backups and settings.
 * 
 * For socket volumes, we ALWAYS use Docker named volumes (not host paths)
 * because Unix domain sockets don't work on macOS filesystems mounted into Finch VM.
 * 
 * PostgreSQL data uses a host bind mount on both operating systems so it
 * persists at a predictable target-host path. The socket stays in a named
 * volume because Unix sockets do not work reliably on macOS host mounts.
 * 
 * @param imageVersions - Image of each container
 * @param deploymentPaths - OS-specific deployment paths
 * @param config - Deployment configuration with port and certificate settings
 */
export function generateComposeFile(
    imageVersions: DeploymentState['imageVersions'],
    deploymentPaths: DeploymentPathStrategy,
    config: Pick<DeploymentConfiguration, 'network' | 'volumes'>
): string {
    // Keep PostgreSQL data on the target host for persistence and backups.
    const dbDataPath = path.join(deploymentPaths.volumePath, 'db_data');

    // Backups are kept apart from the database's own volumes, and on the host so that they can be copied elsewhere.
    const dbBackupsPath = path.join(deploymentPaths.volumePath, 'db_backups');

    // Socket MUST always be a named volume (Unix sockets don't work on mounted filesystems)
    const dbSocketVolume = 'db_socket';

    // Get port mappings from configuration
    const httpPort = config.network?.httpPort || 80;
    const httpsPort = config.network?.httpsPort || 443;

    // Determine if HTTPS is enabled and certificates are provided
    const enableHttps = Boolean(config.network?.enableHttps && config.volumes?.certPath);
    const httpsPortMapping = enableHttps ? `      - "0.0.0.0:${httpsPort}:443"\n` : '';
    const frontendHttpsEnvironment = `      - ENABLE_HTTPS=${enableHttps}\n`;

    // Build certificate volume mount if HTTPS is enabled
    // Certificates are transferred to {configPath}/certs on the remote host
    const remoteCertPath = path.join(deploymentPaths.configPath, 'certs');
    const certVolumeConfig = enableHttps
        ? `    volumes:\n      - ${remoteCertPath}:/etc/nginx/certs:ro\n`
        : '';

    return `version: '3.8'

services:
  database:
    image: ${imageVersions.database}
    container_name: cultivate_database
    volumes:
      - ${dbDataPath}:/var/lib/postgresql/data
      - ${dbSocketVolume}:/var/run/postgresql
    environment:
      - POSTGRES_USER=apiuser
      - POSTGRES_DB=cultivate
    networks:
      - backend
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U apiuser -d cultivate"]
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 30s

  backend:
    image: ${imageVersions.backend}
    container_name: cultivate_backend
    depends_on:
      database:
        condition: service_healthy
    volumes:
      - ${dbSocketVolume}:/var/run/postgresql:rw
      - ${dbBackupsPath}:/var/lib/cultivate/backups
    environment:
      - DATABASE_URL=postgresql://apiuser@localhost/cultivate?host=/var/run/postgresql
      - NODE_ENV=production
      - PORT=3000
      - CORS_ORIGIN=\${CORS_ORIGIN:-*}
      - SRP_ROOT_ADMIN_EMAIL=\${SRP_ROOT_ADMIN_EMAIL:-admin@example.com}
      - SRP_ROOT_ADMIN_PASSWORD=\${SRP_ROOT_ADMIN_PASSWORD:-changeme}
      - JWT_SECRET=\${JWT_SECRET:-change-this-in-production}
      - JWT_ACCESS_TOKEN_EXPIRY=\${JWT_ACCESS_TOKEN_EXPIRY:-15m}
      - JWT_REFRESH_TOKEN_EXPIRY=\${JWT_REFRESH_TOKEN_EXPIRY:-7d}
      - SMTP_HOST=\${SMTP_HOST}
      - SMTP_PORT=\${SMTP_PORT:-587}
      - SMTP_SECURE=\${SMTP_SECURE:-false}
      - SMTP_USER=\${SMTP_USER}
      - SMTP_PASSWORD=\${SMTP_PASSWORD}
      - SMTP_FROM_ADDRESS=\${SMTP_FROM_ADDRESS}
      - FRONTEND_URL=\${FRONTEND_URL}
      # Where clients reach /mcp and /oauth (the MCP server); defaults to FRONTEND_URL
      - PUBLIC_URL=\${PUBLIC_URL:-}
      # Largest backup that can be imported, in MB; defaults to 1024
      - BACKUP_IMPORT_MAX_MB=\${BACKUP_IMPORT_MAX_MB:-}
    networks:
      - backend
    healthcheck:
      test: ["CMD", "wget", "--quiet", "--tries=1", "--spider", "http://localhost:3000/health"]
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 30s

  frontend:
    image: ${imageVersions.frontend}
    container_name: cultivate_frontend
    depends_on:
      backend:
        condition: service_healthy
    ports:
      - "0.0.0.0:${httpPort}:80"
${httpsPortMapping}    environment:
${frontendHttpsEnvironment}      - VITE_BACKEND_URL=/api/v1
${certVolumeConfig}    networks:
      - backend
    healthcheck:
      test: ["CMD", "wget", "--quiet", "--tries=1", "--spider", "http://localhost:80"]
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 10s

networks:
  backend:
    driver: bridge

volumes:
  db_socket:
    driver: local
`;
}
