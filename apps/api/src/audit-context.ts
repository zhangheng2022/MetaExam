import type { FastifyRequest } from 'fastify';
import type { AuditContext } from '@metaexam/db';

export function auditContext(request: FastifyRequest): AuditContext {
  return { requestId: request.id, ip: request.ip };
}
