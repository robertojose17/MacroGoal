import type {RewardState, RewardStore} from './contract';

// Presentation only. Store-confirmed billing and eligibility remain authoritative.
export function rewardOfferCopy(es:boolean,store:RewardStore) {
  const android=store==='android';
  return {
    title:es?'Gana un mes GRATIS de Premium':'Earn a FREE month of Premium',
    qualifier: android
      ? (es?'Premium mensual: 25 días válidos con 85+. Sin extensión confirmada por Google Play para ese cobro, se aplica el precio mensual mostrado si la renovación sigue activa.':'Monthly Premium: 25 qualifying days at 85+. Without a Google Play-confirmed extension for that charge, the displayed monthly price applies if auto-renew is on.')
      : (es?'25 días válidos con 85+ en el ciclo (hasta 30 días). La renovación se cobra al precio normal si Apple no confirma el mes gratis. Debes aceptar la oferta de Apple.':'25 qualifying days at 85+ in your cycle (up to 30 days). Regular renewal price applies unless Apple confirms the free month. Accept the Apple offer.'),
    detailsLabel:es?'Cómo funciona':'How it works',
    details:es?'El primer mes se paga. Completa 25 días no necesariamente consecutivos dentro de tu ciclo mensual (hasta 30 días). Verificamos el registro real de comida de cada día y la puntuación de 85+ al cerrar ese día en tu horario local. Las comidas solo planificadas o registradas con fecha pasada no cuentan. Una recompensa por ciclo. Mantienes los mismos beneficios Premium durante un mes gratis confirmado.':'The first month is paid. Complete 25 days, not necessarily consecutive, within your monthly cycle (up to 30 days). We verify food actually logged that day and the 85+ score when your local day closes. Planned-only and backdated food logs do not count. One reward per cycle. Your Premium benefits stay the same during a confirmed free month.',
    management: android
      ? (es?'Puedes gestionar o cancelar la renovación en Google Play > Pagos y suscripciones > Suscripciones.':'Manage or cancel auto-renew in Google Play > Payments & subscriptions > Subscriptions.')
      : (es?'Puedes gestionar o cancelar la renovación en Ajustes > tu cuenta de Apple > Suscripciones.':'Manage or cancel auto-renew in Settings > your Apple Account > Subscriptions.'),
  };
}
export function rewardDashboardTitle(es:boolean,state:RewardState,optedOut:boolean) {
  if(state==='confirmed') return es?'¡Mes gratis confirmado!':'Free month confirmed!';
  if(state==='tracking') return es?'Gana un mes GRATIS de Premium':'Earn a FREE month of Premium';
  if(optedOut) return es?'Recompensa ganada; renovación pendiente':'Reward earned; renewal pending';
  return es?'Recompensa ganada; confirmación pendiente':'Reward earned; confirmation pending';
}
