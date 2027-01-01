import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// @ts-expect-error scripts/check-package.mjs is a plain Node ESM script
import { checkPackage } from '../scripts/check-package.mjs';

describe('OpenChamber extension package validation', () => {
  it('validates manifest, icon, panel IIFE bundle, and service Node bundle', async () => {
    const result = await checkPackage();
    assert.equal(
      result.ok,
      true,
      `Package validation failed:\n${result.problems.join('\n')}`,
    );
    assert.equal(result.manifest?.apiVersion, 1);
    assert.equal(result.manifest?.contributes?.panel?.id, 'beads');
    assert.equal(result.manifest?.contributes?.panel?.name, 'Beads');
    assert.equal(result.manifest?.contributes?.attach, 'panel');
    assert.deepEqual(result.manifest?.contributes?.service?.permissions?.exec, ['bd']);
  });
});
