import kingsCross from '../data/kings-cross-research.json' with {type:'json'};

function normalise(text){
  return text.normalize('NFKD').toLowerCase().replace(/['’]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
}

export function createResearchProvider(manifests){
  const identities=new Map();
  for(const manifest of manifests)for(const alias of [manifest.station.name,...manifest.station.aliases]){
    const key=normalise(alias),previous=identities.get(key);
    identities.set(key,previous===undefined||previous===manifest?manifest:null);
  }
  return {identify(labels){
    const matches=new Set(labels.map(label=>identities.get(normalise(label))).filter(Boolean));
    return matches.size===1?[...matches][0]:null;
  }};
}

export const stationResearch=createResearchProvider([kingsCross]);
