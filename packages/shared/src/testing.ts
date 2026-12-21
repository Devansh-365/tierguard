/**
 * @freemium-guard/shared/testing
 *
 * Test utilities for packages that depend on @freemium-guard/shared.
 * Import from '@freemium-guard/shared/testing' in test files.
 *
 * NOT for production use.
 */

export { adapterTestSuite } from './testing/adapter-suite.js'
export { databasePortConformanceSuite } from './testing/conformance-suite.js'
export {
  MAGIC_APP_ID,
  MAGIC_EMAILS,
  MAGIC_IPS,
  MAGIC_PHONES,
  makeMagicHash,
  TEST_DATABASE_URL,
  TEST_HMAC_SECRET,
} from './testing/fixtures.js'
export { createInMemoryDatabase, InMemoryDatabase, InMemoryStore } from './testing/in-memory-db.js'
