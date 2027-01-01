import { Request, Response, NextFunction } from 'express';
import { ZodType, ZodError } from 'zod';
import { ErrorCode, HttpStatus } from '../utils/constants';
import { tagMiddleware } from '../mcp/route-metadata';

export class ValidationMiddleware {
  /**
   * Middleware to validate request body against a Zod schema
   */
  static validateBody(schema: ZodType) {
    return tagMiddleware((req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = schema.parse(req.body);
        req.body = parsed; // Update req.body with transformed values
        next();
      } catch (error) {
        if (error instanceof ZodError) {
          return res.status(HttpStatus.BAD_REQUEST).json({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Invalid request data',
            details: error.issues.map((err) => ({
              path: err.path.join('.'),
              message: err.message,
            })),
          });
        }
        next(error);
      }
    }, { validates: { target: 'body', schema } });
  }

  /**
   * Middleware to validate query parameters against a Zod schema
   */
  static validateQuery(schema: ZodType) {
    return tagMiddleware((req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = schema.parse(req.query);
        // Update req.query with transformed values. Express defines it as a getter, so it cannot be assigned
        Object.defineProperty(req, 'query', { value: parsed, writable: true, enumerable: true, configurable: true });
        next();
      } catch (error) {
        if (error instanceof ZodError) {
          return res.status(HttpStatus.BAD_REQUEST).json({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Invalid query parameters',
            details: error.issues.map((err) => ({
              path: err.path.join('.'),
              message: err.message,
            })),
          });
        }
        next(error);
      }
    }, { validates: { target: 'query', schema } });
  }

  /**
   * Middleware to validate path parameters against a Zod schema
   */
  static validateParams(schema: ZodType) {
    return tagMiddleware((req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = schema.parse(req.params);
        req.params = parsed as Request['params']; // Update req.params with transformed values
        next();
      } catch (error) {
        if (error instanceof ZodError) {
          return res.status(HttpStatus.BAD_REQUEST).json({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Invalid path parameters',
            details: error.issues.map((err) => ({
              path: err.path.join('.'),
              message: err.message,
            })),
          });
        }
        next(error);
      }
    }, { validates: { target: 'params', schema } });
  }
}
