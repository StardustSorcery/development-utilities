import {Injectable, Module} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import {describe, expect, it} from 'vitest';
import {
  assertSingleAsyncOption,
  createAsyncOptionsProviders,
  type ModuleAsyncOptions,
} from '../index.js';

interface SampleClientOptions {
  readonly endpoint: string;
  readonly timeoutMs: number;
}

interface SampleClientOptionsFactory {
  createSampleClientOptions():
    SampleClientOptions | Promise<SampleClientOptions>;
}

type SampleClientAsyncOptions = ModuleAsyncOptions<
  SampleClientOptions,
  'createSampleClientOptions',
  {readonly connectionName?: string}
>;

describe('assertSingleAsyncOption & createAsyncOptionsProviders', () => {
  it('enforces single async strategy (useFactory xor useClass xor useExisting)', () => {
    expect(() => {
      assertSingleAsyncOption('SampleModule.forRootAsync', {});
    }).toThrow(
      'SampleModule.forRootAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
    );

    @Injectable()
    class DummyFactory implements SampleClientOptionsFactory {
      createSampleClientOptions(): SampleClientOptions {
        return {endpoint: 'http://localhost', timeoutMs: 1000};
      }
    }

    expect(() => {
      assertSingleAsyncOption('SampleModule.forRootAsync', {
        useFactory: () => ({endpoint: 'http://localhost', timeoutMs: 1000}),
        useClass: DummyFactory,
      });
    }).toThrow(
      'SampleModule.forRootAsync requires exactly one of "useFactory", "useClass", or "useExisting".',
    );

    expect(() => {
      assertSingleAsyncOption('SampleModule.forRootAsync', {
        useFactory: () => ({endpoint: 'http://localhost', timeoutMs: 1000}),
      });
    }).not.toThrow();
  });

  it('builds working NestJS providers for dynamic per-call symbols across useFactory, useClass, and useExisting', async () => {
    const ENDPOINT_TOKEN = Symbol('ENDPOINT_TOKEN');

    function registerSampleClientAsync(
      optionsToken: symbol,
      asyncOptions: SampleClientAsyncOptions,
    ) {
      return {
        module: class SampleDynamicHostModule {},
        imports: [...(asyncOptions.imports ?? [])],
        providers: createAsyncOptionsProviders({
          caller: 'SampleModule.forRootAsync',
          optionsToken,
          asyncOptions,
          factoryMethodName: 'createSampleClientOptions',
        }),
        exports: [optionsToken],
      };
    }

    @Module({
      providers: [{provide: ENDPOINT_TOKEN, useValue: 'https://api.internal'}],
      exports: [ENDPOINT_TOKEN],
    })
    class UpstreamConfigModule {}

    const factoryOptionsToken = Symbol('SAMPLE_FACTORY_OPTIONS');
    const factoryModule = await Test.createTestingModule({
      imports: [
        registerSampleClientAsync(factoryOptionsToken, {
          connectionName: 'primary',
          imports: [UpstreamConfigModule],
          inject: [ENDPOINT_TOKEN],
          useFactory: (endpoint: string): SampleClientOptions => ({
            endpoint,
            timeoutMs: 2500,
          }),
        }),
      ],
    }).compile();

    try {
      expect(
        factoryModule.get<SampleClientOptions>(factoryOptionsToken),
      ).toEqual({
        endpoint: 'https://api.internal',
        timeoutMs: 2500,
      });
    } finally {
      await factoryModule.close();
    }

    @Injectable()
    class SampleOptionsFactoryImpl implements SampleClientOptionsFactory {
      createSampleClientOptions(): Promise<SampleClientOptions> {
        return Promise.resolve({
          endpoint: 'https://class.internal',
          timeoutMs: 4000,
        });
      }
    }

    const classOptionsToken = Symbol('SAMPLE_CLASS_OPTIONS');
    const classModule = await Test.createTestingModule({
      imports: [
        registerSampleClientAsync(classOptionsToken, {
          useClass: SampleOptionsFactoryImpl,
        }),
      ],
    }).compile();

    try {
      expect(classModule.get<SampleClientOptions>(classOptionsToken)).toEqual({
        endpoint: 'https://class.internal',
        timeoutMs: 4000,
      });
    } finally {
      await classModule.close();
    }

    @Module({
      providers: [SampleOptionsFactoryImpl],
      exports: [SampleOptionsFactoryImpl],
    })
    class ExistingFactoryModule {}

    const existingOptionsToken = Symbol('SAMPLE_EXISTING_OPTIONS');
    const existingModule = await Test.createTestingModule({
      imports: [
        registerSampleClientAsync(existingOptionsToken, {
          imports: [ExistingFactoryModule],
          useExisting: SampleOptionsFactoryImpl,
        }),
      ],
    }).compile();

    try {
      expect(
        existingModule.get<SampleClientOptions>(existingOptionsToken),
      ).toEqual({
        endpoint: 'https://class.internal',
        timeoutMs: 4000,
      });
    } finally {
      await existingModule.close();
    }
  });
});
