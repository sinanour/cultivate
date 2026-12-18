import { Request, Response, NextFunction } from 'express';
import { ZodType, ZodError } from 'zod';
import { ErrorCode, HttpStatus } from '../utils/constants';

export class ValidationMiddleware {
  /**
   * Middleware to validate request body against a Zod schema
   */
  static validateBody(schema: ZodType) {
    return (req: Request, res: Response, next: NextFunction) => {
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
    };
  }

  /**
   * Middleware to validate query parameters against a Zod schema
   */
  static validateQuery(schema: ZodType) {
    return (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = schema.parse(req.query);
        req.query = parsed as Request['query']; // Update req.query with transformed values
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
    };
  }

  /**
   * Middleware to validate path parameters against a Zod schema
   */
  static validateParams(schema: ZodType) {
    return (req: Request, res: Response, next: NextFunction) => {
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
    };
  }
}
