// Loaded before SDK imports, including in child CLI processes.
import net from 'node:net'
import tls from 'node:tls'
import { syncBuiltinESMExports } from 'node:module'

function blocked() { throw new Error('Outbound network disabled in offline tests') }
net.Socket.prototype.connect = blocked
net.connect = net.createConnection = tls.connect = blocked
globalThis.fetch = blocked
syncBuiltinESMExports()
