import type {DynamicModule, ModuleMetadata} from '@nestjs/common';

type ImportedModuleEntry = NonNullable<ModuleMetadata['imports']>[number];
export type SyncImportedModuleEntry = Exclude<
  ImportedModuleEntry,
  Promise<DynamicModule>
>;

function isExportableModule(
  entry: ImportedModuleEntry,
): entry is SyncImportedModuleEntry {
  return !(
    typeof entry === 'object' &&
    'then' in entry &&
    typeof entry.then === 'function'
  );
}

export function filterExportableImports(
  imports: readonly ImportedModuleEntry[],
): SyncImportedModuleEntry[] {
  return imports.filter(isExportableModule);
}

export function assertSingleAsyncOption(
  moduleName: string,
  asyncOptions: {
    readonly useFactory?: unknown;
    readonly useClass?: unknown;
    readonly useExisting?: unknown;
  },
): void {
  const configured = [
    asyncOptions.useFactory !== undefined,
    asyncOptions.useClass !== undefined,
    asyncOptions.useExisting !== undefined,
  ].filter(Boolean).length;

  if (configured !== 1) {
    throw new Error(
      `${moduleName}.forRootAsync requires exactly one of "useFactory", "useClass", or "useExisting".`,
    );
  }
}
