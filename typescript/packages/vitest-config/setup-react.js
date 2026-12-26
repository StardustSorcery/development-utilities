// @ts-check
import {afterEach} from 'vitest';

/**
 * @param {unknown} error
 * @param {string} packageName
 * @returns {boolean}
 */
function isMissingOptionalPeer(error, packageName) {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const code = /** @type {{readonly code?: unknown}} */ (error).code;
  const message = /** @type {{readonly message?: unknown}} */ (error).message;
  if (code !== 'ERR_MODULE_NOT_FOUND' || typeof message !== 'string') {
    return false;
  }
  return (
    message.includes(`'${packageName}'`) ||
    message.includes(`'${packageName}/`) ||
    message.includes(`"${packageName}"`) ||
    message.includes(`"${packageName}/`)
  );
}

try {
  const rtlSpecifier = '@testing-library/react';
  const rtl = /** @type {{readonly cleanup: () => void}} */ (
    await import(rtlSpecifier)
  );
  afterEach(() => {
    rtl.cleanup();
  });
} catch (error) {
  if (!isMissingOptionalPeer(error, '@testing-library/react')) {
    throw error;
  }
}

try {
  const jestDomSpecifier = '@testing-library/jest-dom/vitest';
  await import(jestDomSpecifier);
} catch (error) {
  if (!isMissingOptionalPeer(error, '@testing-library/jest-dom')) {
    throw error;
  }
}
