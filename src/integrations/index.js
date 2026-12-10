/**
 * Integration registry: kind → adapter (specification 7.1).
 * Adding a provider is a new file plus one line here — no screen changes:
 * the integrations screen and the sync worker read everything from the
 * adapter's describe() and its capabilities.
 */
const { Bipro430Adapter } = require('./bipro/norm-430');
const { BiproTaaAdapter } = require('./bipro/norm-420-425');
const { EnergyComparisonAdapter } = require('./energy/comparison');
const { ProviderDirectAdapter } = require('./energy/provider-direct');

const adapters = new Map();
function register(adapter) { adapters.set(adapter.kind, adapter); }

register(new Bipro430Adapter());
register(new EnergyComparisonAdapter());
register(new BiproTaaAdapter());
register(new ProviderDirectAdapter());

function get(kind) { return adapters.get(kind) || null; }
function list() { return [...adapters.values()].map(a => a.describe()); }

module.exports = { get, list, register };
