-- ============================================================
-- v2.0 — 004: provider directory (global, shared by every tenant)
-- Default notice periods per provider and sector make extraction accurate.
-- Sender domains let the inbox recognise provider mail.
-- Idempotent: existing rows are completed, missing ones are added.
-- ============================================================

CREATE TEMP TABLE _prov (name text, service text, sector text, notice int, domains text[]) ON COMMIT DROP;
INSERT INTO _prov VALUES
  ('Vattenfall',         'electricity','energy',   42, ARRAY['vattenfall.de']),
  ('E.ON',               'electricity','energy',   42, ARRAY['eon.de','eon.com']),
  ('EnBW',               'electricity','energy',   42, ARRAY['enbw.com']),
  ('EWE',                'electricity','energy',   42, ARRAY['ewe.de']),
  ('Yello Strom',        'electricity','energy',   42, ARRAY['yello.de']),
  ('LichtBlick',         'electricity','energy',   42, ARRAY['lichtblick.de']),
  ('Octopus Energy',     'electricity','energy',   30, ARRAY['octopusenergy.de']),
  ('Tibber',             'electricity','energy',   30, ARRAY['tibber.com']),
  ('eprimo',             'electricity','energy',   42, ARRAY['eprimo.de']),
  ('Naturstrom',         'electricity','energy',   42, ARRAY['naturstrom.de']),
  ('Grünwelt Energie',   'electricity','energy',   42, ARRAY['gruenwelt.de']),
  ('Stadtwerke',         'electricity','energy',   42, ARRAY[]::text[]),
  ('Telekom',            'internet',   'telecom',  90, ARRAY['telekom.de','t-online.de']),
  ('Vodafone',           'internet',   'telecom',  90, ARRAY['vodafone.de','vodafone.com']),
  ('1&1',                'internet',   'telecom',  90, ARRAY['1und1.de']),
  ('O2 Telefónica',      'mobile',     'telecom',  90, ARRAY['o2online.de','telefonica.de']),
  ('congstar',           'mobile',     'telecom',  30, ARRAY['congstar.de']),
  ('PYUR',               'internet',   'telecom',  90, ARRAY['pyur.com']),
  ('Deutsche Glasfaser', 'internet',   'telecom',  90, ARRAY['deutsche-glasfaser.de']),
  ('Allianz',            'liability',  'insurance',90, ARRAY['allianz.de']),
  ('AXA',                'liability',  'insurance',90, ARRAY['axa.de']),
  ('HUK-COBURG',         'kfz',        'insurance',30, ARRAY['huk.de','huk-coburg.de']),
  ('ERGO',               'liability',  'insurance',90, ARRAY['ergo.de']),
  ('Generali',           'liability',  'insurance',90, ARRAY['generali.de']),
  ('R+V',                'liability',  'insurance',90, ARRAY['ruv.de']),
  ('DEVK',               'kfz',        'insurance',30, ARRAY['devk.de']),
  ('Signal Iduna',       'health',     'insurance',90, ARRAY['signal-iduna.de']),
  ('HanseMerkur',        'health',     'insurance',90, ARRAY['hansemerkur.de']),
  ('Barmenia',           'health',     'insurance',90, ARRAY['barmenia.de']),
  ('Debeka',             'health',     'insurance',90, ARRAY['debeka.de']),
  ('Gothaer',            'home',       'insurance',90, ARRAY['gothaer.de']),
  ('Zurich',             'home',       'insurance',90, ARRAY['zurich.de']),
  ('ARAG',               'legal',      'insurance',90, ARRAY['arag.de']),
  ('ADAC',               'kfz',        'insurance',30, ARRAY['adac.de']),
  ('CosmosDirekt',       'kfz',        'insurance',30, ARRAY['cosmosdirekt.de']),
  ('LVM',                'kfz',        'insurance',30, ARRAY['lvm.de']);

-- complete the providers that already exist globally
UPDATE providers p
   SET sector = coalesce(p.sector, x.sector::sector_t),
       domains = CASE WHEN cardinality(p.domains) = 0 THEN x.domains ELSE p.domains END,
       default_notice_days = coalesce(p.default_notice_days, x.notice)
  FROM _prov x
 WHERE p.tenant_id IS NULL AND lower(p.name) = lower(x.name);

-- add the missing ones
INSERT INTO providers (tenant_id, name, service_type, default_notice_days, sector, domains)
SELECT NULL, x.name, x.service::service_t, x.notice, x.sector::sector_t, x.domains
  FROM _prov x
 WHERE NOT EXISTS (SELECT 1 FROM providers p WHERE p.tenant_id IS NULL AND lower(p.name) = lower(x.name));

-- every global provider gets its sector from its service type
UPDATE providers SET sector = CASE
    WHEN service_type IN ('electricity','gas') THEN 'energy'::sector_t
    WHEN service_type IN ('internet','mobile') THEN 'telecom'::sector_t
    WHEN service_type IS NULL OR service_type = 'other' THEN NULL
    ELSE 'insurance'::sector_t END
 WHERE tenant_id IS NULL AND sector IS NULL;
