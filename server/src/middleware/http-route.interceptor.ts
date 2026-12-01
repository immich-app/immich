import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { context as otelContext } from '@opentelemetry/api';
import { RPCType, getRPCMetadata } from '@opentelemetry/core';
import { Request } from 'express';
import { Observable } from 'rxjs';

/** Labels HTTP metrics with the matched route template (e.g. `/api/albums/:id`). */
@Injectable()
export class HttpRouteInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler<any>): Observable<any> {
    const rpcMetadata = getRPCMetadata(otelContext.active());
    if (rpcMetadata?.type === RPCType.HTTP) {
      rpcMetadata.route = context.switchToHttp().getRequest<Request>().route?.path;
    }

    return next.handle();
  }
}
