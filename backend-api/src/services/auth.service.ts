import * as bcrypt from 'bcrypt';
import * as jwt from 'jsonwebtoken';
import { UserRepository } from '../repositories/user.repository';
import {
    LoginCredentials,
    TokenPayload,
    AuthTokens,
    RefreshTokenPayload,
    UserInfo,
    PasswordResetTokenPayload,
} from '../types/auth.types';
import { GeographicAuthorizationService } from './geographic-authorization.service';
import { EmailService } from './email.service';

export class AuthService {
    private readonly SALT_ROUNDS = 10;
    private readonly ACCESS_TOKEN_EXPIRY = process.env.JWT_ACCESS_TOKEN_EXPIRY || '15m';
    private readonly REFRESH_TOKEN_EXPIRY = process.env.JWT_REFRESH_TOKEN_EXPIRY || '7d';
    private readonly JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';

    constructor(
        private userRepository: UserRepository,
        private geographicAuthorizationService?: GeographicAuthorizationService,
        private emailService?: EmailService
    ) { }

    async hashPassword(password: string): Promise<string> {
        return bcrypt.hash(password, this.SALT_ROUNDS);
    }

    async verifyPassword(password: string, hash: string): Promise<boolean> {
        return bcrypt.compare(password, hash);
    }

    generateAccessToken(payload: TokenPayload): string {
        return jwt.sign(payload, this.JWT_SECRET, {
            expiresIn: this.ACCESS_TOKEN_EXPIRY,
    } as jwt.SignOptions);
  }

    generateRefreshToken(payload: RefreshTokenPayload): string {
        return jwt.sign(payload, this.JWT_SECRET, {
            expiresIn: this.REFRESH_TOKEN_EXPIRY,
    } as jwt.SignOptions);
  }

    /** Signs any token with the API's key: OAuth access tokens use this (see OAuthService). */
    signToken(payload: object, options: jwt.SignOptions): string {
        return jwt.sign(payload, this.JWT_SECRET, options);
    }

    verifyToken<T = TokenPayload>(token: string): T {
        return jwt.verify(token, this.JWT_SECRET) as T;
    }

    async login(credentials: LoginCredentials): Promise<AuthTokens> {
        const { email, password } = credentials;

      const user = await this.userRepository.findByEmail(email);
      if (!user) {
          throw new Error('Invalid credentials');
      }

      const isPasswordValid = await this.verifyPassword(password, user.passwordHash);
      if (!isPasswordValid) {
          throw new Error('Invalid credentials');
      }

        // Get authorization info for JWT token
        let authorizedAreaIds: string[] = [];
        let readOnlyAreaIds: string[] = [];
        let hasGeographicRestrictions = false;

        if (this.geographicAuthorizationService) {
            const authInfo = await this.geographicAuthorizationService.getAuthorizationInfo(user.id);
            authorizedAreaIds = authInfo.authorizedAreaIds;
            readOnlyAreaIds = authInfo.readOnlyAreaIds;
            hasGeographicRestrictions = authInfo.hasGeographicRestrictions;
        }

      const accessToken = this.generateAccessToken({
          userId: user.id,
          email: user.email,
          role: user.role,
          authorizedAreaIds,
          readOnlyAreaIds,
          hasGeographicRestrictions,
      });

      const refreshToken = this.generateRefreshToken({
          userId: user.id,
      });

      return {
          accessToken,
          refreshToken,
          user: {
              id: user.id,
              email: user.email,
              role: user.role,
              displayName: user.displayName,
          },
      };
  }

    async refreshAccessToken(refreshToken: string): Promise<AuthTokens> {
        try {
        const payload = this.verifyToken<RefreshTokenPayload>(refreshToken);

        const user = await this.userRepository.findById(payload.userId);
        if (!user) {
            throw new Error('User not found');
        }

            // Validate refresh token against lastInvalidationTimestamp
            if (user.lastInvalidationTimestamp && payload.iat) {
                const tokenIssuedAt = new Date(payload.iat * 1000); // Convert Unix timestamp to Date
                if (tokenIssuedAt < user.lastInvalidationTimestamp) {
                    throw new Error('Token has been invalidated');
                }
            }

            // Get authorization info for JWT token
            let authorizedAreaIds: string[] = [];
            let readOnlyAreaIds: string[] = [];
            let hasGeographicRestrictions = false;

            if (this.geographicAuthorizationService) {
                const authInfo = await this.geographicAuthorizationService.getAuthorizationInfo(user.id);
                authorizedAreaIds = authInfo.authorizedAreaIds;
                readOnlyAreaIds = authInfo.readOnlyAreaIds;
                hasGeographicRestrictions = authInfo.hasGeographicRestrictions;
            }

        const newAccessToken = this.generateAccessToken({
            userId: user.id,
            email: user.email,
            role: user.role,
            authorizedAreaIds,
            readOnlyAreaIds,
            hasGeographicRestrictions,
        });

        const newRefreshToken = this.generateRefreshToken({
            userId: user.id,
        });

          return {
              accessToken: newAccessToken,
              refreshToken: newRefreshToken,
              user: {
                  id: user.id,
                  email: user.email,
                  role: user.role,
                  displayName: user.displayName,
              },
          };
      } catch {
          throw new Error('Invalid refresh token');
      }
  }

    async getUserInfo(userId: string): Promise<UserInfo> {
        const user = await this.userRepository.findById(userId);
        if (!user) {
            throw new Error('User not found');
        }

      return {
          id: user.id,
          displayName: user.displayName,
          email: user.email,
          role: user.role,
          theme: user.theme,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
      };
  }

    validateAccessToken(token: string): TokenPayload {
        try {
            return this.verifyToken<TokenPayload>(token);
        } catch {
            throw new Error('Invalid or expired token');
        }
    }

    /**
     * Generate a password reset token
     * Token expires in 15 minutes and has no API access except password reset
     */
    generatePasswordResetToken(payload: PasswordResetTokenPayload): string {
        return jwt.sign(payload, this.JWT_SECRET, {
            expiresIn: '15m', // Short-lived token
        } as jwt.SignOptions);
    }

    /**
     * Generate a password reset token for the given email
     * Returns true for both existing and non-existing emails (silent failure)
     */
    async requestPasswordReset(email: string): Promise<boolean> {
        const user = await this.userRepository.findByEmail(email);

        // Silent failure for non-existent emails (prevent enumeration)
        if (!user) {
            return true; // Return success without doing anything
        }

        // Generate short-lived token with minimal scope
        const resetToken = this.generatePasswordResetToken({
            email: user.email,
            userId: user.id,
            purpose: 'password_reset',
        });

        // Send email with reset link
        if (this.emailService) {
            await this.emailService.sendPasswordResetEmail(user.email, resetToken);
        }

        return true;
    }

    /**
     * Validate password reset token and update password
     */
    async resetPassword(token: string, newPassword: string): Promise<void> {
        // Verify token
        let payload: PasswordResetTokenPayload;
        try {
            payload = this.verifyToken<PasswordResetTokenPayload>(token);
        } catch {
            throw new Error('Invalid or expired reset token');
        }

        // Verify token purpose
        if (payload.purpose !== 'password_reset') {
            throw new Error('Invalid token type');
        }

        // Get user from token (not from request parameter)
        const user = await this.userRepository.findByEmail(payload.email);
        if (!user) {
            throw new Error('User not found');
        }

        // Hash new password
        const passwordHash = await this.hashPassword(newPassword);

        // Update password
        await this.userRepository.update(user.id, { passwordHash });
    }

    /**
     * Invalidate all tokens for a user by updating lastInvalidationTimestamp
     * This forces re-authentication on all devices
     */
    async invalidateTokens(userId: string): Promise<void> {
        const user = await this.userRepository.findById(userId);
        if (!user) {
            throw new Error('User not found');
        }

        // Update lastInvalidationTimestamp to current time
        await this.userRepository.update(userId, {
            lastInvalidationTimestamp: new Date(),
        });
    }
}
