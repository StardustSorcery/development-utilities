import type {
  InjectionToken,
  LoggerService,
  ModuleMetadata,
  Provider,
} from '@nestjs/common';
import type {
  HealthIndicatorFunction,
  HealthIndicatorStatus,
  TerminusModuleOptions,
} from '@nestjs/terminus';

export type HealthErrorLogStyle = NonNullable<
  TerminusModuleOptions['errorLogStyle']
>;

/**
 * {@link HealthModule} の設定オブジェクトを DI コンテナへ登録するトークン。
 */
export const HEALTH_MODULE_OPTIONS = Symbol('HEALTH_MODULE_OPTIONS');

/**
 * DI プロバイダを注入して {@link HealthIndicatorFunction} 配列を構築するファクトリ定義。
 */
export interface HealthIndicatorsFactory {
  /** 注入されたプロバイダからインジケータ関数配列を生成するファクトリ関数。 */
  readonly useFactory: (
    ...args: never[]
  ) =>
    | readonly HealthIndicatorFunction[]
    | Promise<readonly HealthIndicatorFunction[]>;
  /** `useFactory` の引数へ順番に注入する DI トークン配列。 */
  readonly inject?: readonly InjectionToken[];
}

/**
 * Liveness / Readiness の追加インジケータ指定形式（配列または DI ファクトリ）。
 */
export type HealthIndicatorsOption =
  readonly HealthIndicatorFunction[] | HealthIndicatorsFactory;

/**
 * {@link HealthModule.register} の設定オプション。
 */
export interface HealthModuleOptions {
  /**
   * Liveness Probe エンドポイントのパス（`app.setGlobalPrefix` の影響を受けないルートパス）。
   *
   * @default '/livez'
   */
  readonly livenessPath?: string;
  /**
   * Readiness Probe エンドポイントのパス（`app.setGlobalPrefix` の影響を受けないルートパス）。
   *
   * @default '/readyz'
   */
  readonly readinessPath?: string;
  /**
   * 起動時の Liveness 初期状態。
   *
   * @default 'up'
   */
  readonly initialLiveness?: HealthIndicatorStatus;
  /**
   * 起動時の Readiness 初期状態。
   * キャッシュウォームアップ完了後に `HealthStateService.setReadinessUp()` で開放したい場合は `'down'` を指定する。
   *
   * @default 'up'
   */
  readonly initialReadiness?: HealthIndicatorStatus;
  /** Liveness チェックに追加するカスタムインジケータ群。 */
  readonly livenessIndicators?: HealthIndicatorsOption;
  /** Readiness チェックに追加するカスタムインジケータ群（DB・外部接続確認など）。 */
  readonly readinessIndicators?: HealthIndicatorsOption;
  /**
   * `SIGTERM` 受信時にトラフィックドレインを待機するミリ秒数（`@nestjs/terminus` へ委譲）。
   *
   * @default 0
   */
  readonly gracefulShutdownTimeoutMs?: number;
  /**
   * ヘルスチェック失敗時のエラーログ出力形式（`@nestjs/terminus` へ委譲）。
   *
   * @default 'json'
   */
  readonly errorLogStyle?: HealthErrorLogStyle;
  /** `@nestjs/terminus` に渡すロガー設定（`false` でログ出力を無効化）。 */
  readonly logger?: LoggerService | boolean;
  /** `HealthStateService` をグローバルスコープで公開するかどうか。 */
  readonly isGlobal?: boolean;
  /** モジュールスコープに追加インポートする NestJS モジュール群。 */
  readonly imports?: ModuleMetadata['imports'];
  /** モジュールスコープに追加登録する NestJS プロバイダ群。 */
  readonly providers?: Provider[];
}

/**
 * {@link HealthModule.registerAsync} の非同期設定オプション。
 */
export interface HealthModuleAsyncOptions {
  /** `HealthStateService` をグローバルスコープで公開するかどうか。 */
  readonly isGlobal?: boolean;
  /** モジュールスコープにインポートする NestJS モジュール群。 */
  readonly imports?: ModuleMetadata['imports'];
  /** `useFactory` の引数へ順番に注入する DI トークン配列。 */
  readonly inject?: readonly InjectionToken[];
  /** {@link HealthModuleOptions} を生成する非同期／同期ファクトリ関数。 */
  readonly useFactory: (
    ...args: never[]
  ) => HealthModuleOptions | Promise<HealthModuleOptions>;
  /** モジュールスコープに追加登録する補助プロバイダ群。 */
  readonly extraProviders?: Provider[];
}
