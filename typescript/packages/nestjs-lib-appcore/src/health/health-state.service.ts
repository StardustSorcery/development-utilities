import {Inject, Injectable, Optional} from '@nestjs/common';
import {
  HealthIndicatorService,
  type HealthIndicatorResult,
  type HealthIndicatorStatus,
} from '@nestjs/terminus';
import {
  HEALTH_MODULE_OPTIONS,
  type HealthModuleOptions,
} from './health-module.options.js';

/**
 * ヘルス状態に付与する追加メタデータ（`status` キーは予約済みのため除外）。
 */
export type HealthStateMetadata = Readonly<
  Record<string, unknown> & {readonly status?: never}
>;

function normalizeDetails(
  details?: HealthStateMetadata | string,
): Record<string, unknown> | undefined {
  if (details === undefined) {
    return undefined;
  }
  if (typeof details === 'string') {
    return {message: details};
  }
  const {status: _reserved, ...rest} = details as Record<string, unknown>;
  return rest;
}

/**
 * NestJS アプリケーション内部から Kubernetes Liveness / Readiness の UP・DOWN 状態を動的に制御するサービス。
 *
 * `@nestjs/terminus` の {@link HealthIndicatorService} を内部で使用し、
 * メンテナンス移行・トラフィックドレイン・ウォームアップ待機・致命的障害検知などを表現できる。
 */
@Injectable()
export class HealthStateService {
  private livenessStatus: HealthIndicatorStatus;
  private livenessDetails: Record<string, unknown> | undefined;
  private readinessStatus: HealthIndicatorStatus;
  private readinessDetails: Record<string, unknown> | undefined;

  constructor(
    private readonly healthIndicatorService: HealthIndicatorService,
    @Optional()
    @Inject(HEALTH_MODULE_OPTIONS)
    options?: HealthModuleOptions,
  ) {
    this.livenessStatus = options?.initialLiveness ?? 'up';
    this.readinessStatus = options?.initialReadiness ?? 'up';
  }

  /** Liveness を `up`（正常）に設定する。 */
  setLivenessUp(details?: HealthStateMetadata | string): void {
    this.livenessStatus = 'up';
    this.livenessDetails = normalizeDetails(details);
  }

  /** Liveness を `down`（異常・Pod 再起動対象）に設定する。 */
  setLivenessDown(details?: HealthStateMetadata | string): void {
    this.livenessStatus = 'down';
    this.livenessDetails = normalizeDetails(details);
  }

  /** Readiness を `up`（トラフィック受付可能）に設定する。 */
  setReadinessUp(details?: HealthStateMetadata | string): void {
    this.readinessStatus = 'up';
    this.readinessDetails = normalizeDetails(details);
  }

  /** Readiness を `down`（トラフィック受付停止・Service エンドポイント除外対象）に設定する。 */
  setReadinessDown(details?: HealthStateMetadata | string): void {
    this.readinessStatus = 'down';
    this.readinessDetails = normalizeDetails(details);
  }

  /** 現在の Liveness が `up` かどうかを返す。 */
  isLivenessUp(): boolean {
    return this.livenessStatus === 'up';
  }

  /** 現在の Readiness が `up` かどうかを返す。 */
  isReadinessUp(): boolean {
    return this.readinessStatus === 'up';
  }

  /** `@nestjs/terminus` 用の Liveness インジケータ結果を生成する。 */
  checkLiveness(key = 'liveness'): HealthIndicatorResult {
    const indicator = this.healthIndicatorService.check(key);
    return this.livenessStatus === 'up'
      ? indicator.up(this.livenessDetails)
      : indicator.down(this.livenessDetails);
  }

  /** `@nestjs/terminus` 用の Readiness インジケータ結果を生成する。 */
  checkReadiness(key = 'readiness'): HealthIndicatorResult {
    const indicator = this.healthIndicatorService.check(key);
    return this.readinessStatus === 'up'
      ? indicator.up(this.readinessDetails)
      : indicator.down(this.readinessDetails);
  }
}
