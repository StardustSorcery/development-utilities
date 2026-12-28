# `@stardustsorcery/nestjs-lib-mongodb`

Clean Architecture 準拠の 5 カテゴリ（4 レイヤー）命名体系の **L3b `{framework}-lib-{stack}`** に位置づく、**`infra` 層および `app` 層から安全に参照可能な NestJS 向け公式 `mongodb` ドライバ統合パッケージ**です。`@stardustsorcery/nestjs-lib-appcore`・`@nestjs/terminus`・Express への依存を一切持たず（`peerDependencies` は `@nestjs/common`, `@stardustsorcery/lib-common`, `@stardustsorcery/nestjs-lib-common`, `mongodb`, `reflect-metadata`, `zod` のみ）、Zod v4 検証付きの `ConfigService` 統合設定解決・DI 管理接続ライフサイクル・メソッドレベル宣言的 `@Transactional()`（`MongodbTransactionManager` + `ClientSession` 自動注入 `Collection` Proxy）・Readiness プローブ連携を提供します。

- **`ConfigService` 統合 & Kubernetes Secret 解決（`resolveMongodbConfig`, `MongodbModule.forRootFromConfig`）**: `@stardustsorcery/nestjs-lib-common` の `ConfigService`（`ConfigReader`）を介して `<PREFIX>_<KEY>`、`*_FILE` シークレットファイル、およびマウントされた Kubernetes `Secret` ディレクトリ（`<PREFIX>_SECRETS_DIR` / `secretsDir`）の 3 段階フォールバック（メモリ内ファイル読取キャッシュ付き）を解決し、Zod v4 スキーマで厳密に検証します。URI モードと個別パラメータモード（`HOST` / `HOSTS` 等）の双方に対応し、パスワードは末尾改行（`\r?\n`）のみを除去して `MongoClientOptions.auth` へ安全に分離渡しします。
- **宣言的 `@Transactional()` 統合（`MongodbTransactionManager` & `ClientSession` 自動注入 `Collection` Proxy）**:
  - `MongodbTransactionManager` は `@stardustsorcery/nestjs-lib-common` の `TransactionManager<ClientSession>` を実装し、既定で RDBMS / Spring `@Transactional()` と同一の **1-shot 実行**（`startTransaction` -> `commitTransaction` / `abortTransaction` -> `endSession`）を行うため、UseCase メソッドが暗黙リトライで二重実行されません（`retryTransientErrors: true` 指定時のみ `session.withTransaction` による一時エラー再試行へオプトイン可能）。
  - `MongodbModule`（`forRoot` / `forRootAsync` / `forRootFromConfig`）は `@Optional()` で `TransactionManagerRegistry` を検出し（`TransactionModule` 未使用時も単独動作可能）、自動登録とシャットダウン時の登録解除を行います。
  - `connection.collection(name)` および `MongodbModule.forFeature([...])`（`@InjectMongodbCollection(...)`）は `AsyncLocalStorage` 上のアクティブな `ClientSession` を自動注入する `Collection` Proxy を返すため、**リポジトリのメソッド引数に `session` を引き回す必要がありません**（生コレクションが必要な場合は `connection.rawCollection(name)` を利用可能）。
- **デフォルト・名前付き接続対応の NestJS 動的モジュール（`MongodbModule`）**: `forRoot` / `forRootAsync` / `forRootFromConfig` と `forFeature` により、単一または複数の名前付き MongoDB 接続を衝突なく DI 管理し、`OnModuleDestroy` / `OnApplicationShutdown` で冪等にクローズします。
- **`@nestjs/terminus` 非依存の Readiness ヘルスインジケータ（`createMongodbReadinessIndicator`）**: 構造的 `HealthIndicatorServiceLike` インターフェースのみで `connection.ping({ timeoutMs })` を実行し、`@stardustsorcery/nestjs-lib-appcore` の `HealthModule`（`/readyz`）契約に適合する `up` / `down` 結果を返します（異常時は機密 URI を露出せず HTTP 503 を誘発）。

## 責務境界（やること・やらないこと）

| やること（`nestjs-lib-mongodb` の責務）                                                                                     | やらないこと（他パッケージ・アプリ層の責務）                                                              |
| --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `ConfigReader` / 環境変数 / `*_FILE` / Kubernetes `secretsDir` からの Zod v4 検証付き接続設定解決（`resolveMongodbConfig`） | `@stardustsorcery/lib-common`・`nestjs-lib-common`・`mongodb` シンボルの再エクスポート（`export *` 禁止） |
| `MongodbModule.forRoot` / `forRootAsync` / `forRootFromConfig` / `forFeature` と `Symbol.for` DI トークン・注入デコレータ   | `@stardustsorcery/nestjs-lib-appcore` や `@nestjs/terminus` へのランタイム依存                            |
| `@Transactional()` 用 `MongodbTransactionManager` 自動登録と `ClientSession` 自動注入 `Collection` Proxy                    | Mongoose / Prisma 等の ORM ラッパーや業務ドメイン固有のドキュメントスキーマ・インデックス定義             |
| 構造的 `HealthIndicatorServiceLike` を用いた Readiness インジケータ生成（`createMongodbReadinessIndicator`）                | `/livez`・`/readyz` HTTP エンドポイント自体のマウント（`nestjs-lib-appcore` `HealthModule` の責務）       |

## インストール

```bash
pnpm add @stardustsorcery/nestjs-lib-mongodb @stardustsorcery/nestjs-lib-common @stardustsorcery/lib-common mongodb zod
```

Peer dependencies: `@nestjs/common`（`^11.0.0 || ^12.0.0`）, `@stardustsorcery/lib-common`（`^1.0.0`）, `@stardustsorcery/nestjs-lib-common`（`^2.0.0`）, `mongodb`（`^6.0.0 || ^7.0.0`）, `reflect-metadata`（`^0.2.0`）, `zod`（`^4.0.0`）

## クイックスタート

### 1. `infra` 層リポジトリ & `usecase` 層 `@Transactional()`（`session` 引数引き回し不要）

```ts
import {Injectable, Module} from '@nestjs/common';
import {Transactional} from '@stardustsorcery/nestjs-lib-common';
import {
  InjectMongodbCollection,
  MongodbModule,
} from '@stardustsorcery/nestjs-lib-mongodb';
import type {Collection} from 'mongodb';

interface ActivityDoc {
  readonly _id: string;
  readonly actorId: string;
  readonly createdAt: Date;
}

@Injectable()
export class MongoActivityRepository {
  constructor(
    @InjectMongodbCollection('activities', 'activity-store')
    private readonly activities: Collection<ActivityDoc>,
  ) {}

  // Collection Proxy がアクティブな ClientSession を自動注入するため session 引数は不要
  async insert(doc: ActivityDoc): Promise<void> {
    await this.activities.insertOne(doc);
  }
}

@Injectable()
export class RecordActivitiesUseCase {
  constructor(private readonly repository: MongoActivityRepository) {}

  // UseCase 層は DB ドライバ非依存の @Transactional() のみに依存
  @Transactional()
  async execute(first: ActivityDoc, second: ActivityDoc): Promise<void> {
    await this.repository.insert(first);
    await this.repository.insert(second);
  }
}

@Module({
  imports: [MongodbModule.forFeature(['activities'], 'activity-store')],
  providers: [MongoActivityRepository, RecordActivitiesUseCase],
  exports: [RecordActivitiesUseCase],
})
export class ActivityModule {}
```

### 2. `app` コンポジションルート（`ConfigModule` + `TransactionModule` + `forRootFromConfig` + Readiness Probe 配線）

```ts
import {Module} from '@nestjs/common';
import {
  AppCoreModule,
  HealthIndicatorService,
} from '@stardustsorcery/nestjs-lib-appcore';
import {
  ConfigModule,
  TransactionModule,
} from '@stardustsorcery/nestjs-lib-common';
import {
  MongodbConnection,
  MongodbModule,
  createMongodbConnectionToken,
  createMongodbReadinessIndicator,
} from '@stardustsorcery/nestjs-lib-mongodb';
import {ActivityModule} from './activity.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({isGlobal: true}),
    TransactionModule.forRoot({isGlobal: true}),
    MongodbModule.forRootFromConfig({
      connectionName: 'activity-store',
      isDefaultTransactionManager: true,
      isGlobal: true,
      pingOnInit: true,
      prefix: 'ACTIVITY_STORE_MONGODB',
    }),
    AppCoreModule.forRoot({
      serviceName: 'activity-api',
      health: {
        readinessIndicators: {
          inject: [
            HealthIndicatorService,
            createMongodbConnectionToken('activity-store'),
          ],
          useFactory: (
            healthIndicatorService: HealthIndicatorService,
            activityStoreMongodbConnection: MongodbConnection,
          ) => [
            createMongodbReadinessIndicator(
              activityStoreMongodbConnection,
              healthIndicatorService,
              {
                key: 'activity_store_mongodb',
                timeoutMs: 1500,
              },
            ),
          ],
        },
      },
    }),
    ActivityModule,
  ],
})
export class AppModule {}
```

## 環境変数・Secret ファイル解決仕様（`resolveMongodbConfig`）

既定プレフィックスは `MONGODB`（`options.prefix` で変更可能）です。各設定キー（`SECRETS_DIR` 自体を除く）は `@stardustsorcery/nestjs-lib-common` の `ConfigService`（`ConfigReader`）を通じて以下の優先順位で解決されます：

1. `<PREFIX>_<KEY>` 環境変数
2. `<PREFIX>_<KEY>_FILE` 環境変数が指すファイルパス（`<PREFIX>_<KEY>` と両方非空の場合、ファイル読取失敗時、または空ファイル時は `MongodbConfigError`（`extends ConfigError`）を送出）
3. `secretsDir`（`options.secretsDir` または `<PREFIX>_SECRETS_DIR`）配下のシークレットファイル（下表の「`secretsDir` ファイル名」列を参照）

`PASSWORD` は意図的な前後空白を保持するため `trimMode: 'trailing-newline'`（末尾の `\r?\n` のみ除去）で解決し、その他のスカラー項目は `.trim()` を適用します。また `USERNAME` / `PASSWORD` は URI 文字列へ埋め込まず `MongoClientOptions.auth` へ渡し、`options.clientOptions` 指定時は解決済み `MongoClientOptions` の上からマージ（上書き）されます。

### サポートされる設定キー一覧

| キー（`<PREFIX>_<KEY>`）               | `*_FILE` 対応（`<PREFIX>_<KEY>_FILE`）      | `secretsDir` ファイル名       | 型・制約                                                                                                                                    | 既定値                                                        | 説明・適用モード（`uri` / `discrete`）                                                                                                                                  |
| -------------------------------------- | ------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<PREFIX>_SECRETS_DIR`                 | 非対応（`—`）                               | 非対応（`—`）                 | `string`（実在するディレクトリパス。`SECRETS_DIR` 自体には `*_FILE` / `secretsDir` 解決は適用されない）                                     | `—`（`options.secretsDir` 指定時はそちらが優先）              | **共通（`uri` / `discrete`）**: マウントされた Kubernetes `Secret` ディレクトリのパス（`..data` シンボリックリンク構成対応）。                                          |
| `<PREFIX>_URI`                         | `<PREFIX>_URI_FILE`                         | `uri`                         | `string`（`mongodb://` または `mongodb+srv://` スキーム、非空ホスト authority 必須、DB パス内の未エンコード `/` 不可）                      | `—`                                                           | **`uri` モード**: 接続 URI を直接指定して `uri` モードを有効化（`HOST` / `HOSTS` / `PORT` は使用しない）。URI に DB パスが含まれない場合は `DATABASE` の指定が必須。    |
| `<PREFIX>_HOST`                        | `<PREFIX>_HOST_FILE`                        | `host`                        | `string`（単一ホスト `host` / `host:port` / IPv6 `[::1]:port` / `::1`。空白・`/`・`?`・`#`・`@` 不可、`HOSTS` との同時指定不可）            | `—`                                                           | **`discrete` モード**（`URI` 未指定時）: 単一エンドポイントから `mongodb://<host>:<port>/<database>` を構築（`URI` 指定時は無視）。                                     |
| `<PREFIX>_HOSTS`                       | `<PREFIX>_HOSTS_FILE`                       | `hosts`                       | `string`（カンマ区切りホスト一覧 `host1:27017,host2,[::1]:27018`。各要素は非空かつ `HOST` と同一制約、`HOST` との同時指定不可）             | `—`                                                           | **`discrete` モード**（`URI` 未指定時）: 複数シードホストから `mongodb://<host1>,<host2>,.../<database>` を構築（`URI` 指定時は無視）。                                 |
| `<PREFIX>_PORT`                        | `<PREFIX>_PORT_FILE`                        | `port`                        | `int`（`1..65535`）                                                                                                                         | `27017`（`discrete` モード時）                                | **`discrete` モード**（`URI` 未指定時）: `HOST` / `HOSTS` の各要素で `:port` が省略された際に補完するデフォルト TCP ポート（`URI` 指定時は無視）。                      |
| `<PREFIX>_DATABASE`                    | `<PREFIX>_DATABASE_FILE`                    | `database`                    | `string`（非空、`/` `\` `.` 空白 `"` `$` `*` `\0` 不可。`discrete` モードでは必須、`uri` モードでは URI に DB パスが無い場合に必須）        | `uri` モード時は `URI` 内の DB パス（あれば）、それ以外は `—` | **共通（`uri` / `discrete`）**: 接続先 DB 名（`databaseName`）。`uri` モードでも指定時は URI 内の DB パスを上書きし、`discrete` モードでは生成 URI パスにも設定される。 |
| `<PREFIX>_USERNAME`                    | `<PREFIX>_USERNAME_FILE`                    | `username`                    | `string`（`.trim()` 適用。**`PASSWORD` との同時指定が必須** — 片方のみの指定は `MongodbConfigError`）                                       | `—`                                                           | **共通（`uri` / `discrete`）**: 認証ユーザー名。URI には埋め込まず `MongoClientOptions.auth.username` へ渡す。                                                          |
| `<PREFIX>_PASSWORD`                    | `<PREFIX>_PASSWORD_FILE`                    | `password`                    | `string`（**`trimMode: 'trailing-newline'`** で末尾 `\r?\n` のみ除去。**`USERNAME` との同時指定が必須** — 片方のみは `MongodbConfigError`） | `—`                                                           | **共通（`uri` / `discrete`）**: 認証パスワード。URI には埋め込まず `MongoClientOptions.auth.password` へ安全に渡す。                                                    |
| `<PREFIX>_AUTH_SOURCE`                 | `<PREFIX>_AUTH_SOURCE_FILE`                 | `auth-source`                 | `string`                                                                                                                                    | `—`（ドライバ既定に従う）                                     | **共通（`uri` / `discrete`）**: 認証データベース名（例: `admin`）。`MongoClientOptions.authSource` へ設定。                                                             |
| `<PREFIX>_REPLICA_SET`                 | `<PREFIX>_REPLICA_SET_FILE`                 | `replica-set`                 | `string`                                                                                                                                    | `—`                                                           | **共通（`uri` / `discrete`）**: レプリカセット名（例: `rs0`）。`MongoClientOptions.replicaSet` へ設定。                                                                 |
| `<PREFIX>_DIRECT_CONNECTION`           | `<PREFIX>_DIRECT_CONNECTION_FILE`           | `direct-connection`           | `boolean`（`true` / `1` / `yes` または `false` / `0` / `no`、大文字小文字無視）                                                             | `—`（ドライバ既定に従う）                                     | **共通（`uri` / `discrete`）**: 単一ノードへの直接接続フラグ。`MongoClientOptions.directConnection` へ設定。                                                            |
| `<PREFIX>_TLS`                         | `<PREFIX>_TLS_FILE`                         | `tls`                         | `boolean`（`true` / `1` / `yes` または `false` / `0` / `no`、大文字小文字無視）                                                             | `—`（ドライバ既定に従う）                                     | **共通（`uri` / `discrete`）**: TLS / SSL 接続の有効・無効フラグ。`MongoClientOptions.tls` へ設定。                                                                     |
| `<PREFIX>_TLS_CA_FILE`                 | `<PREFIX>_TLS_CA_FILE_FILE`                 | `tls-ca-file`                 | `string`（CA 証明書 PEM ファイルパス）                                                                                                      | `—`                                                           | **共通（`uri` / `discrete`）**: サーバー証明書検証用 CA 証明書 PEM ファイルのパス。`MongoClientOptions.tlsCAFile` へ設定。                                              |
| `<PREFIX>_TLS_CERT_KEY_FILE`           | `<PREFIX>_TLS_CERT_KEY_FILE_FILE`           | `tls-cert-key-file`           | `string`（クライアント証明書＋秘密鍵 PEM ファイルパス）                                                                                     | `—`                                                           | **共通（`uri` / `discrete`）**: mTLS クライアント証明書・秘密鍵 PEM ファイルのパス。`MongoClientOptions.tlsCertificateKeyFile` へ設定。                                 |
| `<PREFIX>_APP_NAME`                    | `<PREFIX>_APP_NAME_FILE`                    | `app-name`                    | `string`                                                                                                                                    | `—`                                                           | **共通（`uri` / `discrete`）**: MongoDB ハンドシェイク・サーバーログに出力されるアプリケーション名。`MongoClientOptions.appName` へ設定。                               |
| `<PREFIX>_MAX_POOL_SIZE`               | `<PREFIX>_MAX_POOL_SIZE_FILE`               | `max-pool-size`               | `int`（`>= 1`）                                                                                                                             | `—`（ドライバ既定に従う）                                     | **共通（`uri` / `discrete`）**: コネクションプールの最大接続数。`MongoClientOptions.maxPoolSize` へ設定。                                                               |
| `<PREFIX>_MIN_POOL_SIZE`               | `<PREFIX>_MIN_POOL_SIZE_FILE`               | `min-pool-size`               | `int`（`>= 0`、`MAX_POOL_SIZE` 指定時は `<= MAX_POOL_SIZE` — 超過時は `MongodbConfigError`）                                                | `—`（ドライバ既定に従う）                                     | **共通（`uri` / `discrete`）**: コネクションプールの最小維持接続数。`MongoClientOptions.minPoolSize` へ設定。                                                           |
| `<PREFIX>_CONNECT_TIMEOUT_MS`          | `<PREFIX>_CONNECT_TIMEOUT_MS_FILE`          | `connect-timeout-ms`          | `int`（`>= 0`、ミリ秒）                                                                                                                     | `—`（ドライバ既定に従う）                                     | **共通（`uri` / `discrete`）**: TCP ソケット接続確立タイムアウト（ミリ秒）。`MongoClientOptions.connectTimeoutMS` へ設定。                                              |
| `<PREFIX>_SERVER_SELECTION_TIMEOUT_MS` | `<PREFIX>_SERVER_SELECTION_TIMEOUT_MS_FILE` | `server-selection-timeout-ms` | `int`（`>= 0`、ミリ秒）                                                                                                                     | `—`（ドライバ既定に従う）                                     | **共通（`uri` / `discrete`）**: 操作実行時のサーバー選択タイムアウト（ミリ秒）。`MongoClientOptions.serverSelectionTimeoutMS` へ設定。                                  |

## 主なエクスポート一覧

| シンボル                                                                                               | 用途                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `MongodbModule`                                                                                        | `forRoot` / `forRootAsync` / `forRootFromConfig` / `forFeature` を提供する動的 NestJS モジュール                                          |
| `MongodbConnection`                                                                                    | `.client`, `.db`, `.databaseName`, `.currentSession`, `.collection()`（Session Proxy）, `.rawCollection()`, `.ping()`, `.close()`         |
| `MongodbTransactionManager` / `mapMongodbTransactionOptions` / `MongodbTransactionDriverOptionsSchema` | `@Transactional()` 用 1-shot（＋`retryTransientErrors` オプトイン）`TransactionManager<ClientSession>` 実装と厳密な Zod v4 オプション検証 |
| `createSessionAwareCollectionProxy`                                                                    | `Collection<TSchema>` の CRUD / クエリメソッドへアクティブな `ClientSession` を透過注入する Proxy ファクトリ                              |
| `createMongodbClientToken` / `InjectMongodbClient` / `MONGODB_CLIENT_TOKEN`                            | `MongoClient` の DI トークン生成・注入デコレータ・デフォルト接続トークン                                                                  |
| `createMongodbDbToken` / `InjectMongodbDb` / `MONGODB_DB_TOKEN`                                        | `Db` の DI トークン生成・注入デコレータ・デフォルト接続トークン                                                                           |
| `createMongodbConnectionToken` / `InjectMongodbConnection` / `MONGODB_CONNECTION_TOKEN`                | `MongodbConnection` の DI トークン生成・注入デコレータ・デフォルト接続トークン                                                            |
| `createMongodbCollectionToken` / `InjectMongodbCollection`                                             | セッション自動注入 `Collection` の DI トークン生成・注入デコレータ                                                                        |
| `resolveMongodbConfig` / `extractDatabaseNameFromMongodbUri`                                           | `ConfigReader`（`ConfigService`）/ 環境変数・`*_FILE`・Kubernetes `secretsDir` の Zod v4 検証付き解決ユーティリティ                       |
| `MongodbConfigError`                                                                                   | `ConfigError`（`nestjs-lib-common` / `BaseError`）を継承する非公開（`expose: false`）MongoDB 構成エラークラス                             |
| `createMongodbReadinessIndicator` / `HealthIndicatorServiceLike` / `MongodbPingableConnection` 等      | `@nestjs/terminus` 非依存の構造的 Readiness ヘルスチェックインジケータ生成関数と関連型                                                    |
