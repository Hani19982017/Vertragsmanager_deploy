/**
 * Sample data for sandbox mode. Deterministic per day so repeated syncs
 * do not create endless duplicates (external ids repeat).
 */
const N = require('./normalize');

function today(offset) {
  const d = new Date(); d.setUTCDate(d.getUTCDate() + (offset || 0));
  return d.toISOString().slice(0, 10);
}
const stamp = () => today().replace(/-/g, '');

function documents(source) {
  return [
    N.document({
      external_id: source + '-doc-' + stamp() + '-1', file_name: 'Policenkopie_HUK.pdf',
      doc_type: 'confirmation', provider_name: 'HUK-COBURG', contract_number: 'SBX-' + stamp() + '-01',
      received_at: today(), text: 'Testdaten (Sandbox) — Versicherungsschein bestätigt.',
      customer: { first_name: 'Erika', last_name: 'Musterfrau', postal_code: '10115', city: 'Berlin' }
    }),
    N.document({
      external_id: source + '-doc-' + stamp() + '-2', file_name: 'Preisanpassung_Vattenfall.pdf',
      doc_type: 'price_increase', provider_name: 'Vattenfall', received_at: today(),
      text: 'Testdaten (Sandbox) — Preisanpassung zum 01. des übernächsten Monats.'
    })
  ];
}

function portfolio(source) {
  return [
    N.contract({
      external_id: source + '-k-' + stamp() + '-1', service_type: 'liability', provider_name: 'Allianz',
      policy_number: 'SBX-PH-' + stamp(), start_date: today(-300), end_date: today(65), notice_period_days: 90,
      customer: { first_name: 'Erika', last_name: 'Musterfrau', email: 'erika.musterfrau@example.org' }
    })
  ];
}

function quotes(req) {
  const kwh = parseInt((req && req.consumption_kwh) || 2500, 10);
  const mk = (provider, base, ct) => ({
    provider_name: provider, tariff_name: provider + ' Online', base_eur_month: base,
    ct_per_kwh: ct, est_eur_year: Math.round(base * 12 + kwh * ct / 100), sandbox: true
  });
  return [mk('LichtBlick', 11.9, 31.2), mk('Octopus Energy', 9.5, 32.4), mk('EnBW', 12.5, 30.9)]
    .sort((a, b) => a.est_eur_year - b.est_eur_year);
}

module.exports = { documents, portfolio, quotes };
