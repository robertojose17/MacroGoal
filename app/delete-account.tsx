
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Alert, ActivityIndicator, Linking, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { colors, spacing, borderRadius, typography } from '@/styles/commonStyles';
import { useColorScheme } from '@/hooks/useColorScheme';
import { IconSymbol } from '@/components/IconSymbol';
import { TouchableOpacity } from 'react-native';
import { currentErasureSession, erasureReceipts } from '@/utils/erasureReceiptNative';
import { ErasureReceiptStatus, receiptMessage, openErasureHelp, erasureHelpLabel } from '@/components/ErasureReceiptStatus';

export default function DeleteAccountScreen() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const es=i18n.language.startsWith('es');
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [deleting, setDeleting] = useState(false);
  const insets = useSafeAreaInsets();

  const active=useRef(false);const busy=useRef(false);
  const [status,setStatus]=useState<'pending'|'processed'|null>(null);
  useEffect(()=>{active.current=true;void erasureReceipts.check().then(states=>{
    if(active.current){if(states.includes('processed'))setStatus('processed');else if(states.includes('pending'))setStatus('pending');}
  });return()=>{active.current=false;};},[]);
  const handleDeleteAccount=async()=>{
    if(busy.current||status)return;
    busy.current=true;
    let owner:string|undefined;
    try{owner=(await currentErasureSession())?.owner;}catch{}
    if(!owner||!active.current){busy.current=false;if(active.current)Alert.alert(t('common.error'),receiptMessage('owner_changed',es));return;}
    const expected=owner;
    Alert.alert(t('deleteAccount.confirmTitle'),
      es?'Solicitarás el borrado permanente de esta cuenta. Esto no cancela tu suscripción.':'You are requesting permanent deletion of this account. This does not cancel your subscription.',[
      {text:t('deleteAccount.cancel'),style:'cancel',onPress:()=>{busy.current=false;}},
      {text:t('deleteAccount.delete'),style:'destructive',onPress:async()=>{
        if(!active.current){busy.current=false;return;}
        setDeleting(true);
        try{
          const result=await erasureReceipts.submit(expected);
          if(active.current){
            if(result==='pending'||result==='processed')setStatus(result);
            Alert.alert(es?'Estado del borrado':'Deletion status',receiptMessage(result,es),
              result==='device_full'||result==='unavailable'||result==='unknown'?[
                {text:erasureHelpLabel(es),onPress:()=>{void openErasureHelp(es);}},
                {text:'OK',style:'cancel'}
              ]:undefined);
          }
        }finally{busy.current=false;if(active.current)setDeleting(false);}
      }}
    ],{cancelable:false});
  };
  const manageSubscription=async()=>{
    const url=Platform.OS==='ios'?'https://apps.apple.com/account/subscriptions':
      'https://play.google.com/store/account/subscriptions?package=com.robertojose.macrogoal';
    try{await Linking.openURL(url);}catch{Alert.alert(t('common.error'),es?'Abre la tienda para gestionar tu suscripción.':'Open your store to manage your subscription.');}
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]} edges={['top']}>
      <View style={[styles.header, { paddingTop: insets.top }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <IconSymbol
            ios_icon_name="chevron.left"
            android_material_icon_name="arrow-back"
            size={24}
            color={isDark ? colors.textDark : colors.text}
          />
        </TouchableOpacity>
        <Text style={[styles.title, { color: isDark ? colors.textDark : colors.text }]}>
          {t('deleteAccount.title')}
        </Text>
        <View style={styles.placeholder} />
      </View>

      <ScrollView 
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.warningCard, { backgroundColor: isDark ? colors.cardDark : colors.card, borderColor: colors.error }]}>
          <IconSymbol
            ios_icon_name="exclamationmark.triangle.fill"
            android_material_icon_name="warning"
            size={48}
            color={colors.error}
          />
          <Text style={[styles.warningTitle, { color: colors.error }]}>
            {t('deleteAccount.warningTitle')}
          </Text>
          <Text style={[styles.warningText, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
            {t('deleteAccount.warningIntro')}
          </Text>
          <View style={styles.listContainer}>
            <Text style={[styles.listItem, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
              {t('deleteAccount.listProfile')}
            </Text>
            <Text style={[styles.listItem, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
              {t('deleteAccount.listFoodLogs')}
            </Text>
            <Text style={[styles.listItem, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
              {t('deleteAccount.listWeight')}
            </Text>
            <Text style={[styles.listItem, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
              {t('deleteAccount.listGoals')}
            </Text>
            <Text style={[styles.listItem, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
              {es?'El acceso a tu perfil Premium se elimina. La suscripción de la tienda se gestiona por separado.':'Your Premium profile access is deleted. Your store subscription is managed separately.'}
            </Text>
          </View>
          <Text style={[styles.warningText, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
            {es?'El proceso es permanente una vez completado.':'Deletion is permanent once completed.'}
          </Text>
        </View>

        <View style={[styles.infoCard, { backgroundColor: isDark ? colors.cardDark : colors.card }]}>
          <Text style={[styles.infoTitle, { color: isDark ? colors.textDark : colors.text }]}>
            {t('deleteAccount.needHelp')}
          </Text>
          <Text style={[styles.infoText, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
            {t('deleteAccount.needHelpText')}
          </Text>
          <TouchableOpacity accessibilityRole="link" onPress={()=>{void openErasureHelp(es);}} style={{paddingVertical:12}}>
            <Text style={[styles.infoText,{color:isDark?colors.textDark:colors.text,fontWeight:'600',textDecorationLine:'underline'}]}>{erasureHelpLabel(es)}</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity onPress={manageSubscription} accessibilityRole="button" style={styles.infoCard}>
          <Text style={[styles.infoTitle,{color:isDark?colors.textDark:colors.text}]}>{es?'Gestionar suscripción':'Manage subscription'}</Text>
          <Text style={{color:isDark?colors.textSecondaryDark:colors.textSecondary}}>{es?'El borrado no cancela ni reembolsa pagos de la tienda.':'Account deletion does not cancel or refund store payments.'}</Text>
        </TouchableOpacity>
        {status&&<Text style={[styles.infoText,{color:isDark?colors.textDark:colors.text}]}>{receiptMessage(status,es)}</Text>}
        <ErasureReceiptStatus/>
        <TouchableOpacity
          style={[styles.deleteButton, { backgroundColor: colors.error }]}
          onPress={handleDeleteAccount}
          disabled={deleting||status!==null}
        >
          {deleting ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <React.Fragment>
              <IconSymbol
                ios_icon_name="trash.fill"
                android_material_icon_name="delete"
                size={20}
                color="#FFFFFF"
              />
              <Text style={styles.deleteButtonText}>{status?(es?'Solicitud recibida':'Request received'):t('deleteAccount.deleteMyAccount')}</Text>
            </React.Fragment>
          )}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingTop: 0,
    paddingBottom: spacing.md,
  },
  backButton: {
    padding: spacing.xs,
  },
  title: {
    ...typography.h2,
    flex: 1,
    textAlign: 'center',
  },
  placeholder: {
    width: 40,
  },
  scrollContent: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xl,
  },
  warningCard: {
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    alignItems: 'center',
    marginBottom: spacing.md,
    borderWidth: 2,
    boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.08)',
    elevation: 2,
  },
  warningTitle: {
    ...typography.h3,
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    textAlign: 'center',
  },
  warningText: {
    ...typography.body,
    lineHeight: 22,
    marginBottom: spacing.md,
    textAlign: 'center',
  },
  listContainer: {
    alignSelf: 'stretch',
    marginBottom: spacing.md,
  },
  listItem: {
    ...typography.body,
    lineHeight: 24,
    marginBottom: spacing.xs,
  },
  infoCard: {
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    marginBottom: spacing.lg,
    boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.08)',
    elevation: 2,
  },
  infoTitle: {
    ...typography.h3,
    marginBottom: spacing.sm,
  },
  infoText: {
    ...typography.body,
    lineHeight: 22,
  },
  deleteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.md,
    borderRadius: borderRadius.md,
    gap: spacing.sm,
  },
  deleteButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 16,
  },
});

