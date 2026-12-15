import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

interface Bucket {
  count: number;
  resetAt: number;
}

@Injectable()
export class RateLimitService {
  private readonly buckets = new Map<string, Bucket>();

  enforce(key: string, maxRequests: number, windowMs: number): void {
    const now = Date.now();
    const existing = this.buckets.get(key);
    if (!existing || now > existing.resetAt) {
      this.buckets.set(key, { count: 1, resetAt: now + windowMs });
      return;
    }
    if (existing.count >= maxRequests) {
      throw new HttpException(
        {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please try again shortly.',
          retry_after_ms: existing.resetAt - now,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    existing.count += 1;
  }
}
