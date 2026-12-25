export function commentaryDemandKey(env) {
  return (env.AI_QUEUE_PREFIX || 'bull') + ':ai:commentary:demand';
}

export function commentaryMode(env, providerName) {
  return env.AI_COMMENTARY_MODE || (providerName === 'sarvam' ? 'demand' : 'continuous');
}
