import { rideRiderFromInput } from './ride-simulation.mjs';

export const playbackKey = 'kotr27:playback:v1';
export const routeGroups = [
  ['rwgps-57874121'],
  ['rwgps-57873183','rwgps-57874024'],
  ['rwgps-57873112','rwgps-57873019'],
  ['rwgps-57874050','rwgps-57874076'],
];
export const defaultPlayback = () => ({schema:1,mass:'75',enteredUnit:'kg',unit:'kg',ftp:'220',
  route:'rwgps-57873019',variant:'Long'});
export const publicRoute = id => routeGroups.some(group=>group.includes(id));
export function preferredRoute(group, preference) {
  return group[preference === 'Long' && group.length > 1 ? 1 : 0];
}
export function routeChoice(state, route, explicit = false) {
  if (!publicRoute(route)) throw Error('Unknown public route');
  const group = routeGroups.find(group=>group.includes(route));
  return {...state,route,variant:explicit && group.length > 1 ?
    (route === group[0] ? 'Standard' : 'Long') : state.variant};
}
function normalize(value) {
  if (value?.schema !== 1) return null;
  const {schema,mass,ftp,route,variant} = value;
  // mass stays in its original enteredUnit; changing the display unit never
  // requires persisting a rounded conversion. Old records had neither field.
  const legacy = !Object.hasOwn(value,'enteredUnit') && !Object.hasOwn(value,'unit');
  const enteredUnit = legacy ? 'kg' : value.enteredUnit;
  const unit = legacy ? 'kg' : value.unit;
  if (!publicRoute(route) || !['Standard','Long'].includes(variant) ||
      !['kg','lb'].includes(unit) || typeof mass !== 'string' || !mass.trim() ||
      typeof ftp !== 'string' || !ftp.trim() ||
      rideRiderFromInput({mass,ftp,enteredUnit}).status !== 'available') return null;
  return {schema,mass,enteredUnit,unit,ftp,route,variant};
}
// Storage is acquired inside each try: even reading window.localStorage may
// throw. Never touch companion/private keys or silently migrate old consent.
export function playbackPreferences(storage = () => globalThis.localStorage) {
  return {
    read() {
      try {
        const raw = storage().getItem(playbackKey);
        if (raw === null) return {value:defaultPlayback(),notice:''};
        const value = normalize(JSON.parse(raw));
        if (!value) throw Error('Unsupported settings');
        return {value,notice:''};
      } catch {
        return {value:defaultPlayback(),notice:'Saved playback settings unavailable. Using defaults on this visit.'};
      }
    },
    save(value) {
      const settings = normalize(value);
      if (!settings) return {ok:false,notice:'Invalid playback settings. Not saved.'};
      try {
        storage().setItem(playbackKey,JSON.stringify(settings));
        return {ok:true,notice:'Saved on this device.'};
      } catch {
        return {ok:false,notice:'Could not save on this device. Changes apply only to this visit.'};
      }
    },
  };
}
