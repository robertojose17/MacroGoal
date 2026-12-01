import React, {useCallback, useContext, useState} from 'react';
import {Pressable, StyleSheet, Text, View, useColorScheme} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {useFocusEffect} from '@react-navigation/native';
import {useRouter} from 'expo-router';
import {useTranslation} from 'react-i18next';
import {OnboardingEntry} from '@/features/onboarding/entryContext';
import {mayOpenTabs} from '@/features/onboarding/entryGate';
import {supabase} from '@/lib/supabase/client';
import {colors} from '@/styles/commonStyles';
import {authEntryDeadline} from '@/utils/authEntryDeadline';

/** Account-only surface. It never constructs a Community scope or requests other people's data. */
export function OwnerProfilePersonalSurface({checking}: {checking: boolean}) {
  const {owner,gate}=useContext(OnboardingEntry);
  const permitted=mayOpenTabs(owner,gate);
  const [profile,setProfile]=useState<{owner:string;name:string}|null>(null);
  const {i18n}=useTranslation();
  const es=(i18n.resolvedLanguage??i18n.language).startsWith('es');
  const router=useRouter(),dark=useColorScheme()==='dark';
  const fg=dark?colors.textDark:colors.text,muted=dark?colors.textSecondaryDark:colors.textSecondary;

  useFocusEffect(useCallback(()=>{
    let active=true;
    setProfile(null);
    if(owner&&permitted) {
      const actor=owner;
      void (async()=>{
        const before=await authEntryDeadline(supabase.auth.getUser(),6000);
        if(!active||!before||before.error||before.data.user?.id!==actor)return;
        const result=await authEntryDeadline(supabase.from('users').select('id,full_name,username').eq('id',actor).maybeSingle(),6000);
        if(!active||!result||result.error||result.data?.id!==actor)return;
        const after=await authEntryDeadline(supabase.auth.getUser(),6000);
        if(!active||!after||after.error||after.data.user?.id!==actor)return;
        const name=result.data.full_name||result.data.username;
        if(name)setProfile({owner:actor,name});
      })().catch(()=>{ /* Personal settings remain accessible independently of this optional heading. */ });
    }
    return ()=>{active=false;};
  },[owner,permitted]));

  return <SafeAreaView edges={['top']} style={[styles.screen,{backgroundColor:dark?colors.backgroundDark:colors.background}]}>
    <Text accessibilityRole="header" style={[styles.title,{color:fg}]}>{es?'Perfil':'Profile'}</Text>
    {permitted&&<View style={[styles.card,{backgroundColor:dark?colors.cardDark:colors.card,borderColor:dark?colors.cardBorderDark:colors.cardBorder}]}>
      <Text style={[styles.name,{color:fg}]}>{profile?.owner===owner?profile.name:es?'Tu cuenta':'Your account'}</Text>
      <Pressable accessibilityRole="button" style={styles.action} onPress={()=>router.push('/settings')}>
        <Text style={{color:colors.primary,fontWeight:'700'}}>{es?'Abrir ajustes':'Open Settings'}</Text>
      </Pressable>
      <Text accessibilityLiveRegion="polite" style={{color:muted}}>{checking
        ?(es?'Estamos conectando tus publicaciones y amigos.':'Connecting your posts and friends…')
        :(es?'Tus ajustes siguen disponibles. Para tus amigos y publicaciones, abre Perfil cuando tengas conexión.':'Your settings are available. For posts and friends, reopen Profile when you’re online.')}</Text>
    </View>}
  </SafeAreaView>;
}
const styles=StyleSheet.create({
  screen:{flex:1,paddingHorizontal:16,paddingTop:10,gap:14},
  title:{fontWeight:'800',fontSize:24},
  card:{padding:16,borderRadius:16,borderWidth:1,gap:8},
  name:{fontSize:18,fontWeight:'700'},
  action:{minHeight:44,justifyContent:'center',alignSelf:'flex-start'},
});
