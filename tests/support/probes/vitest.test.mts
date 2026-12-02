import { test } from 'vitest';
import { withResources } from '../vitest.mts';
import { probeCase } from './cases.mts';
if (process.env.METAEXAM_PROBE_CASE === 'skip') test.skip('skip', () => {});
else if (process.env.METAEXAM_PROBE_CASE === 'only') test.only('only', () => {});
else test('failure probe', () => withResources(probeCase));
