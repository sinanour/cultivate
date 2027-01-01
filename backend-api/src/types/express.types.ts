import { Request } from 'express';
import { TokenPayload } from './auth.types';

export interface AuthorizationInfo {
  hasGeographicRestrictions: boolean;
  authorizedAreaIds: string[];
  readOnlyAreaIds: string[];
}

export interface AuthenticatedRequest extends Request<Record<string, string>> {
  user?: TokenPayload;
  authorizationInfo?: AuthorizationInfo;
}
