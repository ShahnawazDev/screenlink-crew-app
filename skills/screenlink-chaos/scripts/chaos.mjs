#!/usr/bin/env node
// Launcher for agents that load this skill: `node <skill-dir>/scripts/chaos.mjs --help`.
// Node resolves this file's real path (through Kiro Crew's skill link), so the import below
// reaches the app's own harness and its node_modules.
import { main } from '../../../harness/cli.mjs'

process.exit(await main())
