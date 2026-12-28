import {
  ConfigurableModuleBuilder,
  Module,
  type ConfigurableModuleOptionsFactory,
  type DynamicModule,
  type Provider,
} from '@nestjs/common';
import {assertSingleAsyncOption} from '../module/index.js';
import {
  CONFIG_MODULE_OPTIONS,
  ConfigService,
  type ConfigOptions,
} from './config.service.js';

/**
 * Extra NestJS module registration options for {@link ConfigModule}.
 */
export interface ConfigModuleExtras {
  /**
   * Whether to expose {@link ConfigService} globally.
   *
   * @default true
   */
  readonly isGlobal?: boolean;
  /** Additional helper providers registered in `ConfigModule`'s DI scope. */
  readonly extraProviders?: Provider[];
}

export const {
  ConfigurableModuleClass: ConfigConfigurableModuleClass,
  OPTIONS_TYPE: CONFIG_OPTIONS_TYPE,
  ASYNC_OPTIONS_TYPE: CONFIG_ASYNC_OPTIONS_TYPE,
} = new ConfigurableModuleBuilder<ConfigOptions>({
  optionsInjectionToken: CONFIG_MODULE_OPTIONS,
})
  .setClassMethodName('forRoot')
  .setFactoryMethodName('createConfigOptions')
  .setExtras<ConfigModuleExtras>({isGlobal: true}, (definition, extras) => ({
    ...definition,
    ...((extras.isGlobal ?? true) ? {global: true} : {}),
    providers: [
      ...(definition.providers ?? []),
      ...(extras.extraProviders ?? []),
    ],
  }))
  .build();

export type ConfigModuleOptions = typeof CONFIG_OPTIONS_TYPE;
export type ConfigModuleAsyncOptions = typeof CONFIG_ASYNC_OPTIONS_TYPE;
export type ConfigOptionsFactory = ConfigurableModuleOptionsFactory<
  ConfigOptions,
  'createConfigOptions'
>;

/**
 * DB-agnostic NestJS dynamic module providing {@link ConfigService} backed by environment variables,
 * `*_FILE` secret paths, and Kubernetes `SECRETS_DIR` volumes.
 */
@Module({
  providers: [ConfigService],
  exports: [ConfigService],
})
export class ConfigModule extends ConfigConfigurableModuleClass {
  static override forRoot(options: ConfigModuleOptions = {}): DynamicModule {
    // Eagerly validate prefix option if provided
    new ConfigService(options);
    return super.forRoot(options);
  }

  static override forRootAsync(
    asyncOptions: ConfigModuleAsyncOptions,
  ): DynamicModule {
    assertSingleAsyncOption('ConfigModule.forRootAsync', asyncOptions);
    return super.forRootAsync(asyncOptions);
  }
}
