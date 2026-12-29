import catalog from './assets/ships/catalog.js';

// Preserve variant suffixes. Never choose the first prefix/substring match.
function key(value) {
  return value.normalize('NFKD').toLowerCase().replace(/[\p{M}\p{P}\s]/gu, '');
}

// FleetYards flight models supplement the generated scsh catalog.
// IDs 10001–10005 are local IDs for models without an RSI ID.
const fleetYards = {
  36: 'Merchantman',
  123: '85X',
  179: 'Ursa Fortuna',
  189: 'Mantis',
  215: 'PTV',
  246: 'Fury',
  260: 'Arrastra',
  271: 'Pulse',
  310: 'Hermes',
  311: 'MOTH',
  312: 'Aurora Mk II',
  313: 'Aurora Mk I SE',
  314: 'UTV',
  315: 'M80',
  316: 'Tiburon',
  317: 'Odin',
  318: 'Pitbull',
  319: 'Starlite',
  320: 'Tyilui',
  321: 'Basher',
  322: 'S-65 Stingray',
  323: 'HM6 Auxilia',
  324: 'MFC',
  325: 'Constellation Mk V Centaurus',
  326: 'Skylark',
  327: 'ATLS IKTI Akuma',
  328: 'Sabre Raven EX',
  329: 'Marauder',
  330: 'Hyūn',
  331: 'M60',
  332: 'RAPTOR',
  10001: '600i Executive-Edition',
  10002: 'Bengal',
  10003: 'Dragonfly Starkitten Edition',
  10004: 'Mauler Destroyer',
  10005: 'PELICAN',
};
const models = new Map(Object.entries({ ...catalog, ...fleetYards }).map(([id, name]) => [key(name), id]));

// SDK class identifiers that differ from the model names in the ship catalog.
const aliases = {
  AEGS_Vanguard: 'Vanguard Warden',
  ANVL_C8R_Pisces_Rescue: 'C8R Pisces',
  ANVL_Lightning_F8C: 'F8C Lightning',
  ANVL_Lightning_F8C_Exec: 'F8C Lightning Executive Edition',
  ANVL_Hornet_F7C_Wildfire: 'F7C Hornet Wildfire Mk I',
  ANVL_Hornet_F7CM_Heartseeker: 'F7C-M Super Hornet Heartseeker Mk I',
  ANVL_Auxilia: 'HM6 Auxilia',
  ARGO_ATLS_GEO_IKTI_NTLS: 'ATLS IKTI Akuma',
  ARGO_MPUV_1T: 'MPUV Tractor',
  MPUV: 'MPUV Tractor',
  CRUS_Star_Runner: 'Mercury',
  CRUS_Starfighter_Inferno: 'Ares Inferno',
  CRUS_Starfighter_Ion: 'Ares Ion',
  DRAK_Dragonfly_Pink: 'Dragonfly Starkitten Edition',
  MISC_Raptor_Cargo: 'PELICAN',
  RSI_Aurora_GS_SE: 'Aurora Mk I SE',
  RSI_Aurora_Mk2: 'Aurora Mk II',
  RSI_Bengal_PU_AI_UEE: 'Bengal',
  RSI_Constellation_Mk5_Centaurus: 'Constellation Mk V Centaurus',
  RSI_Ursa_Rover_Emerald: 'Ursa Fortuna',
  VNCL_Mauler: 'Mauler Destroyer',
  MRAI_Guardian_Military: 'Guardian',
  MISC_Fury_Miru: 'Fury MX',
  MISC_Reliant: 'Reliant Kore',
  XIAN_Scout: 'Khartu-Al',
  'Mercury Star Runner': 'Mercury',
  'C8R Pisces Rescue': 'C8R Pisces',
  '起源 600i 旅行版': '600i Touring',
  '起源 600i 探索版': '600i Explorer',
};
for (const variant of ['CL', 'ES', 'LN', 'LX', 'MR']) {
  aliases['RSI_Aurora_GS_' + variant] = 'Aurora ' + variant;
  aliases['Aurora Mk I ' + variant] = 'Aurora ' + variant;
}
for (const variant of ['Andromeda', 'Aquila', 'Phoenix', 'Taurus']) {
  aliases['RSI_Constellation_' + variant + '_GS'] = 'Constellation ' + variant;
  aliases['Constellation Mk IV ' + variant] = 'Constellation ' + variant;
}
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

const classPrefix = /^(?:AEGS|AEGIS|ANVL|ARGO|BANU|CNOU|CRUS|DRAK|DRAKE|ESPR|GAMA|GATAC|GLSN|GRIN|KRIG|KRUGER|MISC|MIRAI|MRAI|ORIG|ORIGIN|RSI|TMBL|VNCL|XIAN|XNAA)_/i;
const maker = /^(?:Aegis(?: Dynamics)?|Anvil(?: Aerospace)?|Argo(?: Astronautics)?|Banu|Consolidated Outland|Crusader(?: Industries)?|Drake(?: Interplanetary)?|Esperia|Gatac(?: Manufacture)?|Greycat(?: Industrial)?|Kruger(?: Intergalactic)?|MISC|Mirai|Origin(?: Jumpworks)?|RSI|Roberts Space Industries|Tumbril|Vanduul|Aopoa)\s+/i;
const wikeloClassSuffix = /_Collector(?:_[a-z0-9]+)*$/i;
const wikeloNameSuffix = /\s+Wikelo(?:\s+[a-z]+)?\s+Special$/i;

function modelId(value, prefix) {
  return models.get(key(value)) || models.get(key(value.replace(prefix, '')));
}

export function shipModel(vehicle) {
  if (!vehicle) return null;
  const type = vehicle.class_name?.trim() || '';
  const baseType = type.replace(wikeloClassSuffix, '');
  const classId = modelId(type, classPrefix) || (baseType !== type && modelId(baseType, classPrefix));
  if (classId) return classId;

  // Localized telemetry can contain a Chinese line and an English line.
  for (const line of (vehicle.name || '').split(/\r?\n/)) {
    const name = line.trim();
    const baseName = name.replace(wikeloNameSuffix, '');
    const id = modelId(name, maker) || (baseName !== name && modelId(baseName, maker));
    if (id) return id;
  }
  return null;
}
