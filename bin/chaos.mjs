#!/usr/bin/env node
// ScreenLink Protocol Chaos Harness, command line. `node bin/chaos.mjs --help` for usage.
import { main } from '../harness/cli.mjs'

const code = await main()
// werift keeps sockets and timers alive a moment after the last link closes; leave now.
process.exit(code)
