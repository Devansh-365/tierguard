// Run the DatabasePort conformance suite against the in-memory database
// to prove both the suite and the in-memory implementation are correct.
import { databasePortConformanceSuite } from './conformance-suite.js'
import { createInMemoryDatabase } from './in-memory-db.js'

databasePortConformanceSuite(() => createInMemoryDatabase())
