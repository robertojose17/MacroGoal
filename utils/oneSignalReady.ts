import Constants from 'expo-constants';
import {Platform} from 'react-native';
// One native initialization flight per JS runtime. No caller may use the SDK before it.
export function createOneSignalReadiness(load:()=>any, appId:string) {
  let flight:Promise<any|null>|undefined;
  return function getReady() {
    if (!flight) flight = Promise.resolve().then(async () => {
      const sdk = load();
      if (!sdk || !appId) return null;
      sdk.OneSignal.initialize(appId);
      // SDK 5.5.14 bridges initialize then this read to native. This is a
      // permission-free completion barrier, not proof of notification consent.
      const permission = await sdk.OneSignal.Notifications.getPermissionAsync();
      return typeof permission === 'boolean' ? sdk : null;
    }).catch(() => null);
    return flight;
  };
}
export const getOneSignalReady=createOneSignalReadiness(()=>{
 if(Platform.OS==='web'||Constants.appOwnership==='expo')return null;
 try{return require('react-native-onesignal');}catch{return null;}
},Constants.expoConfig?.extra?.oneSignalAppId||'9249650b-d254-4323-9e5e-d1c0d99c194a');
