import path from 'path';
import express, { Application } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import swaggerUi from 'swagger-ui-express';
import { getPrismaClient, disconnectPrisma } from './utils/prisma.client';
import { openApiSpec } from './utils/openapi.spec';
import { UserRepository } from './repositories/user.repository';
import { ActivityCategoryRepository } from './repositories/activity-category.repository';
import { ActivityTypeRepository } from './repositories/activity-type.repository';
import { RoleRepository } from './repositories/role.repository';
import { PopulationRepository } from './repositories/population.repository';
import { ParticipantPopulationRepository } from './repositories/participant-population.repository';
import { ParticipantRepository } from './repositories/participant.repository';
import { ParticipantAddressHistoryRepository } from './repositories/participant-address-history.repository';
import { GeographicAreaRepository } from './repositories/geographic-area.repository';
import { VenueRepository } from './repositories/venue.repository';
import { ActivityRepository } from './repositories/activity.repository';
import { ActivityVenueHistoryRepository } from './repositories/activity-venue-history.repository';
import { AssignmentRepository } from './repositories/assignment.repository';
import { AuditLogRepository } from './repositories/audit-log.repository';
import { UserGeographicAuthorizationRepository } from './repositories/user-geographic-authorization.repository';
import { AuthService } from './services/auth.service';
import { EmailService } from './services/email.service';
import { UserService } from './services/user.service';
import { ActivityCategoryService } from './services/activity-category.service';
import { ActivityTypeService } from './services/activity-type.service';
import { RoleService } from './services/role.service';
import { PopulationService } from './services/population.service';
import { ParticipantService } from './services/participant.service';
import { GeographicAreaService } from './services/geographic-area.service';
import { VenueService } from './services/venue.service';
import { ActivityService } from './services/activity.service';
import { AssignmentService } from './services/assignment.service';
import { AnalyticsService } from './services/analytics.service';
import { MapDataService } from './services/map-data.service';
import { SyncService } from './services/sync.service';
import { GeocodingService } from './services/geocoding.service';
import { GeographicAuthorizationService } from './services/geographic-authorization.service';
import { PIIRedactionService } from './services/pii-redaction.service';
import { AuthMiddleware } from './middleware/auth.middleware';
import { AuthorizationMiddleware } from './middleware/authorization.middleware';
import { ErrorHandlerMiddleware } from './middleware/error-handler.middleware';
import { BulkEditService } from './services/bulk-edit.service';
import { VenueMoveService } from './services/venue-move.service';
import { ImportService } from './services/import/import.service';
import { BulkEditRoutes } from './routes/bulk-edit.routes';
import { VenueMoveRoutes } from './routes/venue-move.routes';
import { ImportRoutes } from './routes/import.routes';
import { ExportService } from './services/export.service';
import { ExportRoutes } from './routes/export.routes';
import { UndoService } from './services/undo.service';
import { UndoRoutes } from './routes/undo.routes';
import { UndoRecorderMiddleware } from './middleware/undo-recorder.middleware';
import { AuditLoggingMiddleware } from './middleware/audit-logging.middleware';
import { PIIRedactionMiddleware } from './middleware/pii-redaction.middleware';
import { noCacheMiddleware } from './middleware/no-cache.middleware';
import {
  authRateLimiter,
  smartRateLimiter,
  addRateLimitHeaders,
} from './middleware/rate-limit.middleware';
import { AuthRoutes } from './routes/auth.routes';
import { UserRoutes } from './routes/user.routes';
import { ActivityCategoryRoutes } from './routes/activity-category.routes';
import { ActivityTypeRoutes } from './routes/activity-type.routes';
import { RoleRoutes } from './routes/role.routes';
import { PopulationRoutes } from './routes/population.routes';
import { ParticipantRoutes } from './routes/participant.routes';
import { GeographicAreaRoutes } from './routes/geographic-area.routes';
import { VenueRoutes } from './routes/venue.routes';
import { ActivityRoutes } from './routes/activity.routes';
import { AssignmentRoutes } from './routes/assignment.routes';
import { AnalyticsRoutes } from './routes/analytics.routes';
import { SyncRoutes } from './routes/sync.routes';
import { GeocodingRoutes } from './routes/geocoding.routes';
import { GeographicAuthorizationRoutes } from './routes/geographic-authorization.routes';
import { MapDataRoutes } from './routes/map-data.routes';
import { MergeRoutes } from './routes/merge.routes';
import { SavedReportRepository } from './repositories/saved-report.repository';
import { SavedReportService } from './services/saved-report.service';
import { SavedReportRoutes } from './routes/saved-report.routes';
import { OAuthService } from './services/oauth.service';
import { OAuthRoutes } from './routes/oauth.routes';
import { McpRoutes } from './routes/mcp.routes';
import { MaintenanceMiddleware } from './middleware/maintenance.middleware';
import { BackupService } from './services/backup/backup.service';
import { parseMaxArchiveBytes } from './services/backup/backup-archive';
import { BackupStore } from './services/backup/backup-store';
import { PostgresDatabase } from './services/backup/postgres-database';
import { BackupRoutes } from './routes/backup.routes';
import { parseQueryString } from './utils/query-parser.utils';
import { parseTrustProxy } from './utils/trust-proxy.utils';
import { logger } from './utils/logger';

// Load environment variables
dotenv.config({ quiet: true });

const app: Application = express();
const PORT = process.env.PORT || 3000;

// The API sits behind one reverse proxy (nginx in the frontend container), so the client's IP is the last
// X-Forwarded-For entry. Without this, every request appears to come from nginx and rate limits are shared.
// TRUST_PROXY overrides the hop count for other topologies ("false" when nothing sits in front of the API).
app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));
app.set('query parser', parseQueryString);

// Initialize Prisma client
const prisma = getPrismaClient();

// Initialize repositories
const userRepository = new UserRepository(prisma);
const activityCategoryRepository = new ActivityCategoryRepository(prisma);
const activityTypeRepository = new ActivityTypeRepository(prisma);
const roleRepository = new RoleRepository(prisma);
const populationRepository = new PopulationRepository(prisma);
const participantPopulationRepository = new ParticipantPopulationRepository(prisma);
const participantRepository = new ParticipantRepository(prisma);
const addressHistoryRepository = new ParticipantAddressHistoryRepository(prisma);
const geographicAreaRepository = new GeographicAreaRepository(prisma);
const venueRepository = new VenueRepository(prisma);
const activityRepository = new ActivityRepository(prisma);
const activityVenueHistoryRepository = new ActivityVenueHistoryRepository(prisma);
const assignmentRepository = new AssignmentRepository(prisma);
const auditLogRepository = new AuditLogRepository(prisma);
const userGeographicAuthorizationRepository = new UserGeographicAuthorizationRepository(prisma);

// Initialize services
const piiRedactionService = new PIIRedactionService();
const geographicAuthorizationService = new GeographicAuthorizationService(
  userGeographicAuthorizationRepository,
  geographicAreaRepository,
  userRepository,
  auditLogRepository
);
const emailService = new EmailService();
const authService = new AuthService(userRepository, geographicAuthorizationService, emailService);
const userService = new UserService(userRepository, userGeographicAuthorizationRepository, prisma);
const activityCategoryService = new ActivityCategoryService(activityCategoryRepository);
const activityTypeService = new ActivityTypeService(activityTypeRepository, activityCategoryRepository);
const roleService = new RoleService(roleRepository);
const populationService = new PopulationService(
  populationRepository,
  participantPopulationRepository,
  participantRepository
);
const participantService = new ParticipantService(
  participantRepository,
  addressHistoryRepository,
  assignmentRepository,
  prisma,
  geographicAuthorizationService
);
const geographicAreaService = new GeographicAreaService(geographicAreaRepository, prisma, geographicAuthorizationService);
const venueService = new VenueService(venueRepository, geographicAreaRepository, geographicAuthorizationService, prisma);
const activityService = new ActivityService(
  activityRepository,
  activityTypeRepository,
  activityVenueHistoryRepository,
  venueRepository,
  prisma,
  geographicAuthorizationService
);
const assignmentService = new AssignmentService(
  assignmentRepository,
  activityRepository,
  participantRepository,
  roleRepository
);
const analyticsService = new AnalyticsService(prisma, geographicAreaRepository, geographicAuthorizationService);
const mapDataService = new MapDataService(prisma, geographicAuthorizationService);
const syncService = new SyncService(prisma);
const geocodingService = new GeocodingService();
const bulkEditService = new BulkEditService(prisma);
const venueMoveService = new VenueMoveService(prisma);
const importService = new ImportService(prisma);
const exportService = new ExportService(prisma);
const undoService = new UndoService(prisma);
const savedReportService = new SavedReportService(new SavedReportRepository(prisma));
const oauthService = new OAuthService(prisma, authService, geographicAuthorizationService);

const maintenanceMiddleware = new MaintenanceMiddleware();
const backupService = new BackupService(
  new BackupStore(path.resolve(process.env.BACKUP_DIR || 'backups'), parseMaxArchiveBytes(process.env.BACKUP_IMPORT_MAX_MB)),
  new PostgresDatabase(process.env.DATABASE_URL ?? ''),
  prisma,
  maintenanceMiddleware
);

// Initialize middleware
const authMiddleware = new AuthMiddleware(authService, userRepository, oauthService);
const authorizationMiddleware = new AuthorizationMiddleware();
const auditLoggingMiddleware = new AuditLoggingMiddleware(auditLogRepository);
const piiRedactionMiddleware = new PIIRedactionMiddleware(piiRedactionService);

// Initialize routes
const authRoutes = new AuthRoutes(authService, authMiddleware, auditLoggingMiddleware);
const userRoutes = new UserRoutes(userService, authMiddleware, authorizationMiddleware, auditLoggingMiddleware);
const geographicAuthorizationRoutes = new GeographicAuthorizationRoutes(
  geographicAuthorizationService,
  authMiddleware,
  authorizationMiddleware
);
const activityCategoryRoutes = new ActivityCategoryRoutes(
  activityCategoryService,
  authMiddleware,
  authorizationMiddleware,
  auditLoggingMiddleware
);
const activityTypeRoutes = new ActivityTypeRoutes(
  activityTypeService,
  authMiddleware,
  authorizationMiddleware,
  auditLoggingMiddleware
);
const roleRoutes = new RoleRoutes(roleService, authMiddleware, authorizationMiddleware, auditLoggingMiddleware);
const populationRoutes = new PopulationRoutes(populationService, authMiddleware, authorizationMiddleware, auditLoggingMiddleware);
const participantRoutes = new ParticipantRoutes(
  participantService,
  authMiddleware,
  authorizationMiddleware,
  auditLoggingMiddleware
);
const geographicAreaRoutes = new GeographicAreaRoutes(
  geographicAreaService,
  authMiddleware,
  authorizationMiddleware,
  auditLoggingMiddleware
);
const venueRoutes = new VenueRoutes(venueService, authMiddleware, authorizationMiddleware, auditLoggingMiddleware);
const activityRoutes = new ActivityRoutes(activityService, authMiddleware, authorizationMiddleware, auditLoggingMiddleware);
const assignmentRoutes = new AssignmentRoutes(
  assignmentService,
  authMiddleware,
  authorizationMiddleware,
  auditLoggingMiddleware
);
const analyticsRoutes = new AnalyticsRoutes(
  analyticsService,
  authMiddleware,
  authorizationMiddleware,
  prisma
);
const mapDataRoutes = new MapDataRoutes(
  mapDataService,
  authMiddleware,
  authorizationMiddleware
);
const syncRoutes = new SyncRoutes(syncService, authMiddleware, authorizationMiddleware);
const geocodingRoutes = new GeocodingRoutes(
  geocodingService,
  geographicAreaService,
  authMiddleware,
  authorizationMiddleware
);
const mergeRoutes = new MergeRoutes(authMiddleware, authorizationMiddleware, auditLoggingMiddleware);
const bulkEditRoutes = new BulkEditRoutes(bulkEditService, prisma, authMiddleware, authorizationMiddleware, auditLogRepository);
const venueMoveRoutes = new VenueMoveRoutes(venueMoveService, prisma, authMiddleware, authorizationMiddleware, auditLogRepository);
const importRoutes = new ImportRoutes(importService, prisma, authMiddleware, authorizationMiddleware, auditLogRepository);
const undoRoutes = new UndoRoutes(undoService, authMiddleware, authorizationMiddleware, auditLogRepository);
const savedReportRoutes = new SavedReportRoutes(savedReportService, authMiddleware, authorizationMiddleware, auditLoggingMiddleware);
const exportRoutes = new ExportRoutes(exportService, prisma, authMiddleware, authorizationMiddleware);
const oauthRoutes = new OAuthRoutes(oauthService, authMiddleware);
const backupRoutes = new BackupRoutes(backupService, authMiddleware, authorizationMiddleware);
// Exposes the API routes registered below as MCP tools, which it reads from the app's router on first use
const mcpRoutes = new McpRoutes(app, authMiddleware);

// Middleware
// MCP clients, which may run in a browser, call the MCP endpoint and the OAuth endpoints from any origin. They send
// bearer tokens, never cookies, so these paths allow every origin without credentials; the rest of the API keeps the
// configured origin.
const isOpenCorsPath = (path: string) => /^\/(mcp\/?$|oauth\/(token|register|revoke)$|\.well-known\/oauth-)/.test(path);
const openCors = cors({ origin: '*', exposedHeaders: ['WWW-Authenticate', 'Mcp-Session-Id', 'Mcp-Protocol-Version'] });
const appCors = cors({
  origin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  credentials: true,
});
app.use((req, res, next) => (isOpenCorsPath(req.path) ? openCors : appCors)(req, res, next));
// Tool calls can carry whole files (CSV imports), so the MCP endpoint takes larger bodies than the default.
app.use('/mcp', express.json({ limit: '10mb' }));
// Imports send the parsed file's rows back as JSON, so they need a larger body limit than the default.
// Mounted first: the default parser skips bodies that are already parsed.
app.use('/api/v1/imports', express.json({ limit: '25mb' }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// A request without a body has an empty one, so that routes can read and validate its fields
app.use((req, _res, next) => {
  req.body ??= {};
  next();
});

// Add rate limit headers to all responses
app.use(addRateLimitHeaders);

// CRITICAL: Apply no-cache middleware to all API routes
// This prevents mobile browsers from caching authenticated API responses
// and causing cross-user data leakage
app.use('/api', noCacheMiddleware);

// Health check endpoint
app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', message: 'API is running' });
});

// Everything after this is refused while a restore replaces the data. The restore itself can still be followed.
app.use('/api/v1/backups/operations', smartRateLimiter, backupRoutes.operationRouter);
app.use(maintenanceMiddleware.handle());

// Apply PII redaction middleware to all routes (must be before route handlers)
app.use(piiRedactionMiddleware.intercept());

// Apply PII_RESTRICTED access check globally (works with optional auth)
app.use('/api/v1', authMiddleware.optionalAuthenticate(), authorizationMiddleware.checkPIIRestrictedAccess());

// Record what each request changes, so that users can undo their most recent change
app.use('/api/v1', new UndoRecorderMiddleware(undoService).record());

// API Documentation
app.use('/api/v1/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));
app.get('/api/v1/docs/openapi.json', (_req, res) => {
  res.status(200).json(openApiSpec);
});

// OAuth 2.1 authorization server (discovery documents and /oauth/*) and the MCP endpoint
app.use(oauthRoutes.publicRouter);
app.use('/mcp', mcpRoutes.router);

// API Routes (v1)
// Note: PII_RESTRICTED access check is applied globally above via optionalAuthenticate
app.use('/api/v1/auth', authRateLimiter, authRoutes.getRouter());
app.use('/api/v1/users', smartRateLimiter, userRoutes.getRouter());
app.use('/api/v1/users', smartRateLimiter, geographicAuthorizationRoutes.router);
app.use('/api/v1/activity-categories', smartRateLimiter, activityCategoryRoutes.getRouter());
app.use('/api/v1/activity-types', smartRateLimiter, activityTypeRoutes.getRouter());
app.use('/api/v1/roles', smartRateLimiter, roleRoutes.getRouter());
app.use('/api/v1/undo', smartRateLimiter, undoRoutes.getRouter());
app.use('/api/v1/saved-reports', smartRateLimiter, savedReportRoutes.getRouter());
app.use('/api/v1/oauth', smartRateLimiter, oauthRoutes.apiRouter);
app.use('/api/v1/backups', smartRateLimiter, backupRoutes.router);
app.use('/api/v1', smartRateLimiter, populationRoutes.getRouter());
// Mounted on /api/v1 itself, so they apply the rate limiter per route: a limiter here would count every request.
app.use('/api/v1', bulkEditRoutes.getRouter());
app.use('/api/v1', venueMoveRoutes.getRouter());
app.use('/api/v1', exportRoutes.getRouter());
app.use('/api/v1/imports', smartRateLimiter, importRoutes.getRouter());
app.use('/api/v1/participants', smartRateLimiter, participantRoutes.getRouter());
app.use('/api/v1/geographic-areas', smartRateLimiter, geographicAreaRoutes.getRouter());
app.use('/api/v1/venues', smartRateLimiter, venueRoutes.getRouter());
app.use('/api/v1/activities', smartRateLimiter, activityRoutes.getRouter());
app.use('/api/v1/activities/:id/participants', smartRateLimiter, assignmentRoutes.getRouter());
app.use('/api/v1/analytics', smartRateLimiter, analyticsRoutes.getRouter());
app.use('/api/v1/map', smartRateLimiter, mapDataRoutes.getRouter());
app.use('/api/v1/sync', smartRateLimiter, syncRoutes.getRouter());
app.use('/api/v1/geocoding', smartRateLimiter, geocodingRoutes.getRouter());
app.use('/api/v1', smartRateLimiter, mergeRoutes.getRouter());

// 404 handler for undefined routes
app.use(ErrorHandlerMiddleware.notFound());

// Global error handler (must be last)
app.use(ErrorHandlerMiddleware.handle());

// Graceful shutdown
process.on('SIGINT', async () => {
  logger.info('Shutting down gracefully...');
  backupService.stop();
  await mcpRoutes.close();
  await disconnectPrisma();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  logger.info('Shutting down gracefully...');
  backupService.stop();
  await mcpRoutes.close();
  await disconnectPrisma();
  process.exit(0);
});

// Start server only if not in test environment
if (process.env.NODE_ENV !== 'test') {
  const server = app.listen(PORT, () => {
    logger.info(`Server is running on port ${PORT}`);
    void backupService.start();
  });
  // Node allows 5 minutes for a request to arrive, which is short for importing a large backup over a slow connection.
  // Headers still have a minute.
  server.requestTimeout = 60 * 60 * 1000;
}

export { mcpRoutes };
export default app;
