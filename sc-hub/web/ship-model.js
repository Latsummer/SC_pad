import catalog from './assets/ships/catalog.js';

// Preserve variant suffixes. Never choose the first prefix/substring match.
function key(value) {
  return value.normalize('NFKD').toLowerCase().replace(/[\p{M}\p{P}\s]/gu, '');
}

const models = new Map(Object.entries(catalog).map(([id, name]) => [key(name), id]));

// SDK class identifiers that differ from the model names in the ship catalog.
const aliases = {
  AEGS_Vanguard: 'Vanguard Warden',
  ANVL_C8R_Pisces_Rescue: 'C8R Pisces',
  ANVL_Lightning_F8C: 'F8C Lightning',
  ANVL_Lightning_F8C_Exec: 'F8C Lightning Executive Edition',
  ANVL_Hornet_F7C_Wildfire: 'F7C Hornet Wildfire Mk I',
  ANVL_Hornet_F7CM_Heartseeker: 'F7C-M Super Hornet Heartseeker Mk I',
  CRUS_Star_Runner: 'Mercury',
  CRUS_Starfighter_Inferno: 'Ares Inferno',
  CRUS_Starfighter_Ion: 'Ares Ion',
  MISC_Fury_Miru: 'Fury MX',
  MISC_Reliant: 'Reliant Kore',
  XIAN_Scout: 'Khartu-Al',
  'Mercury Star Runner': 'Mercury',
  'C8R Pisces Rescue': 'C8R Pisces',
  '起源 600i 旅行版': '600i Touring',
  '起源 600i 探索版': '600i Explorer',
};
for (const variant of ['ES', 'CL', 'MR']) aliases['RSI_Zeus_' + variant] = 'Zeus Mk II ' + variant;
for (const variant of ['A2', 'C2', 'M2']) aliases['CRUS_Starlifter_' + variant] = variant + ' Hercules';
for (const [code, name] of Object.entries({
  F7A: 'F7A Hornet', F7C: 'F7C Hornet', F7CM: 'F7C-M Super Hornet',
  F7CR: 'F7C-R Hornet Tracker', F7CS: 'F7C-S Hornet Ghost',
})) {
  aliases['ANVL_Hornet_' + code] = name + ' Mk I';
  aliases['ANVL_Hornet_' + code + '_Mk2'] = name + ' Mk II';
}
for (const [alias, name] of Object.entries(aliases)) {
  const id = models.get(key(name));
  if (id) models.set(key(alias), id);
}

const classPrefix = /^(?:AEGS|AEGIS|ANVL|ARGO|BANU|CNOU|CRUS|DRAK|DRAKE|ESPR|GAMA|GATAC|GLSN|GRIN|KRIG|MISC|MIRAI|MRAI|ORIG|ORIGIN|RSI|TMBL|VNCL|XIAN|XNAA)_/i;
const maker = /^(?:Aegis(?: Dynamics)?|Anvil(?: Aerospace)?|Argo(?: Astronautics)?|Banu|Consolidated Outland|Crusader(?: Industries)?|Drake(?: Interplanetary)?|Esperia|Gatac(?: Manufacture)?|Greycat(?: Industrial)?|Kruger|MISC|Mirai|Origin(?: Jumpworks)?|RSI|Roberts Space Industries|Tumbril|Vanduul|Aopoa)\s+/i;

export function shipModel(vehicle) {
  if (!vehicle) return null;
  const type = vehicle.class_name?.trim() || '';
  const exact = models.get(key(type)) || models.get(key(type.replace(classPrefix, '')));
  if (exact) return exact;

  // Localized telemetry can contain a Chinese line and an English line.
  for (const line of (vehicle.name || '').split(/\r?\n/)) {
    const name = line.trim();
    const id = models.get(key(name)) || models.get(key(name.replace(maker, '')));
    if (id) return id;
  }
  return null;
}
