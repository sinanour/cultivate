# Cultivate - Backend API

RESTful API service for the Cultivate system.

## Tech Stack

- **Runtime**: Node.js 22.22+ or 24.15+
- **Framework**: Express.js 4.x
- **Language**: TypeScript 6.x
- **ORM**: Prisma 7.x (configured in `prisma.config.ts`)
- **Database**: PostgreSQL 14+
- **Authentication**: JWT (jsonwebtoken)
- **Validation**: Zod
- **Password Hashing**: bcrypt

## Project Structure

```
backend-api/
├── src/
│   ├── routes/         # API route handlers
│   ├── services/       # Business logic layer
│   ├── repositories/   # Data access layer
│   ├── middleware/     # Express middleware
│   ├── utils/          # Utility functions
│   ├── types/          # TypeScript type definitions
│   └── index.ts        # Application entry point
├── prisma/             # Prisma schema and migrations
├── dist/               # Compiled JavaScript output
└── tests/              # Test files
```

## Getting Started

### Prerequisites

- Node.js 22.22, 24.15 or higher
- PostgreSQL 14 or higher (or use the automated local setup script)
- npm or yarn

### Installation

1. Install dependencies:
```bash
npm install
```

2. Set up your database:

   **Option A: Automated Local Setup (Recommended for Development)**
   
   Use our automated script to set up a local PostgreSQL database using Finch:
   ```bash
   npm run db:setup
   ```
   
   This script will:
   - Install Finch container runtime if not already installed (open-source, no licensing restrictions)
   - Pull and start a PostgreSQL container
   - Create a persistent volume for your data
   - Output the connection string for your `.env` file
   
   See `scripts/README.md` for detailed documentation about the setup script.
   
   **Option B: Use Your Own PostgreSQL Instance**
   
   If you already have PostgreSQL installed or prefer to use your own instance:
   ```bash
   cp .env.example .env
   # Edit .env with your database credentials
   ```

3. Initialize Prisma:
```bash
npm run prisma:generate
```

4. Run database migrations:
```bash
npm run prisma:migrate
```

### Development

Start the development server:
```bash
npm run dev
```

The API will be available at `http://localhost:3000`

### Building

Build the project:
```bash
npm run build
```

### Testing

Run tests:
```bash
npm test
```

Run tests in watch mode:
```bash
npm run test:watch
```

### Linting and Formatting

Lint code:
```bash
npm run lint
```

Fix linting issues:
```bash
npm run lint:fix
```

Format code:
```bash
npm run format
```

## API Documentation

Once the server is running, API documentation is available at:
- Swagger UI: `http://localhost:3000/api/docs`
- OpenAPI Spec: `http://localhost:3000/api/docs/openapi.json`

## Email Service Configuration

The forgot password feature requires SMTP configuration for sending password reset emails. Add the following environment variables to your `.env` file:

```bash
# Email Service Configuration
SMTP_HOST="smtp.example.com"          # SMTP server hostname
SMTP_PORT="587"                        # SMTP server port (587 for STARTTLS, 465 for SSL)
SMTP_SECURE="false"                    # Use TLS (true for port 465, false for port 587)
SMTP_USER="your-email@example.com"    # SMTP authentication username
SMTP_PASSWORD="your-app-password"     # SMTP authentication password
SMTP_FROM_ADDRESS="noreply@example.com" # Sender email address
FRONTEND_URL="http://localhost:5173"  # Frontend URL for password reset links and the MCP consent page
```

### Common Email Provider Examples

**Gmail:**
- Host: `smtp.gmail.com`
- Port: `587`
- Secure: `false`
- Note: Use an [App Password](https://support.google.com/accounts/answer/185833) instead of your regular password

**Microsoft Exchange/Outlook:**
- Host: `smtp-mail.outlook.com` or `smtp.office365.com`
- Port: `587`
- Secure: `false`

**Yahoo Mail:**
- Host: `smtp.mail.yahoo.com`
- Port: `587`
- Secure: `false`
- Note: Use an [App Password](https://help.yahoo.com/kb/generate-third-party-passwords-sln15241.html)

**SendGrid:**
- Host: `smtp.sendgrid.net`
- Port: `587`
- Secure: `false`
- User: `apikey`
- Password: Your SendGrid API key

**AWS SES:**
- Host: `email-smtp.[region].amazonaws.com` (e.g., `email-smtp.us-east-1.amazonaws.com`)
- Port: `587`
- Secure: `false`
- User/Password: SMTP credentials from IAM

### Security Notes

- Always use app-specific passwords for Gmail and Yahoo (not your account password)
- Store SMTP credentials securely and never commit them to version control
- Use environment variables for all sensitive configuration
- Consider using a dedicated email service (SendGrid, AWS SES) for production

## Backups

The backend backs up its own database to `BACKUP_DIR` (default `./backups`), as Parquet files, and restores them. See
[docs/BACKUPS.md](../docs/BACKUPS.md) and `.kiro/specs/backup-and-restore/design.md`. A restore replays the migrations in
`prisma/migrations` on the backup's data, so **never edit, remove or squash migrations that were released**: backups taken with
them could no longer be restored. The Parquet library is an ES module, which every supported version of Node can load.

## MCP Server and OAuth

The backend hosts an MCP server at `/mcp` that exposes the API routes as tools for AI agents, with its own OAuth 2.1
authorization server (`/oauth/*`, `/.well-known/oauth-*`). See [docs/MCP.md](../docs/MCP.md) and
`.kiro/specs/mcp-server/design.md`.

```env
PUBLIC_URL="http://localhost:3000"   # Where clients reach /mcp and /oauth: the OAuth issuer (default: FRONTEND_URL)
OAUTH_ACCESS_TOKEN_TTL=3600          # Optional, seconds
OAUTH_REFRESH_TOKEN_TTL=2592000      # Optional, seconds (30 days, renewed with each use)
```

In development, connect an MCP client (or `npx @modelcontextprotocol/inspector`) to `http://localhost:3000/mcp`.
Every API route must be in `src/mcp/tool-catalog.ts`, as a tool or excluded: `src/__tests__/mcp/tool-catalog.test.ts`
fails otherwise.

## Scripts

- `npm run dev` - Start development server with hot reload
- `npm run build` - Build for production
- `npm start` - Start production server
- `npm test` - Run tests
- `npm run lint` - Lint code
- `npm run format` - Format code with Prettier
- `npm run prisma:generate` - Generate Prisma client
- `npm run prisma:migrate` - Run database migrations
- `npm run prisma:studio` - Open Prisma Studio
- `npm run db:setup` - Set up local PostgreSQL database using Finch (development only)

## Local Database Setup

For local development, we provide an automated script that sets up PostgreSQL using Finch container runtime:

```bash
npm run db:setup
```

**Why Finch?**
- Open-source (Apache 2.0 license) with no licensing restrictions
- Docker-compatible CLI
- Lightweight and efficient
- Works on macOS, Linux, and Windows (WSL2)
- Maintained by AWS and the open-source community

For detailed documentation about the database setup script, see `scripts/README.md`.

## License

MIT
