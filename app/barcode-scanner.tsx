import { scanPortionDetailsData } from '@/utils/scannedMeasuredPortion';

import React, { useEffect, useRef, useCallback, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Platform, Linking, TextInput, ActivityIndicator, AppState } from 'react-native';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { colors, spacing, borderRadius, typography } from '@/styles/commonStyles';
import { IconSymbol } from '@/components/IconSymbol';
import { toLocalDateString } from '@/utils/dateUtils';
import { supabase, SUPABASE_PROJECT_URL } from '@/lib/supabase/client';
import { gs1ProductGtin, hasValidProductGtin, isAmazonInventoryBarcode, packageBarcodeInput } from '@/utils/packageBarcodeInput';
import { recoveryRouteContext } from '@/utils/recoveryRouteContext';
import { buildSyntheticOffData } from '@/utils/servingParser';

// SDK 54 can report a 12-digit UPC-A as ean13 on iOS. Expand an explicit UPC-E
// before lookup so that an eight-digit EAN-8 cannot collide with that UPC-E.
function retailCameraCode(type: string, data: string): string | null {
  if (typeof type !== 'string' || typeof data !== 'string') return null;
  const kind = type.toLowerCase();
  let code = data.trim();
  if (!/^\d+$/.test(code) || /^0+$/.test(code)) return null;
  if (kind === 'upc_e' || kind === 'upce' || kind.endsWith('.upce') || kind.endsWith('.upc-e')) {
    if (!/^[01]\d{7}$/.test(code)) return null;
    const [system, a, b, c, d, e, last, check] = code;
    const manufacturerAndItem = last <= '2' ? a+b+last+'0000'+c+d+e
      : last === '3' ? a+b+c+'00000'+d+e
      : last === '4' ? a+b+c+d+'00000'+e
      : a+b+c+d+e+'0000'+last;
    code = system+manufacturerAndItem+check;
  } else {
    const lengths = kind === 'ean8' || kind.endsWith('.ean-8') ? [8]
      : kind === 'ean13' || kind.endsWith('.ean-13') ? [12,13]
      : kind === 'upc_a' || kind === 'upca' ? [12]
      : kind === 'itf14' || kind.endsWith('.itf14') || kind.endsWith('.itf-14') ? [14] : [];
    if (!lengths.includes(code.length)) return null;
  }
  return hasValidProductGtin(code) ? code : null;
}

export default function BarcodeScannerScreen() {
  const { t, i18n } = useTranslation();
  const es=i18n.language.startsWith('es');
  const router = useRouter();
  const params = useLocalSearchParams();
  const isFocused = useIsFocused();
  // Match the app's fixed light-palette policy without an impossible dark comparison.
  const isDark = false;

  const mode = (params.mode as string) || 'diary';
  const context = (params.context as string) || undefined;
  const mealType = (params.meal as string) || 'breakfast';
  const date = (params.date as string) || toLocalDateString();
  const returnTo = (params.returnTo as string) || undefined;
  const myMealId = (params.mealId as string) || undefined;
  const planId = (params.planId as string) || undefined;

  const [webBarcode,setWebBarcode]=useState(''),[webError,setWebError]=useState(''),[webBusy,setWebBusy]=useState(false);
  const lookupGeneration=useRef(0),lookupRequest=useRef<AbortController|null>(null);
  const nativeLookupActive=useRef(false),fallbackRouted=useRef(false);
  const [nativeRetry,setNativeRetry]=useState<string|null>(null),[nativeBusy,setNativeBusy]=useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const [appActive,setAppActive]=useState(()=>AppState.currentState == null || AppState.currentState==='active');
  const [closing,setClosing]=useState(false);
  const [nativeCameraClaimed,setNativeCameraClaimed]=useState(false);
  const cameraGeneration=useRef(0);

  // One-scan lock using ref (doesn't cause re-renders)
  const hasScannedRef = useRef(false);
  const isMountedRef = useRef(true);
  const isClosingRef = useRef(false);

  useEffect(() => {
    console.log('[BarcodeScanner] ========== COMPONENT MOUNTED ==========');
    console.log('[BarcodeScanner] Params:', { mode, context, mealType, date, returnTo, myMealId, planId });
    isMountedRef.current = true;

    return () => {
      console.log('[BarcodeScanner] ========== COMPONENT UNMOUNTED ==========');
      isMountedRef.current = false;
    };
  }, [mode, context, mealType, date, returnTo, myMealId, planId]);

  // Stop the camera on background/inactive as well as on a navigator blur.
  // Invalidate callbacks already queued by the old native camera or lookup.
  useEffect(()=>{
    if(Platform.OS==='web')return;
    const subscription=AppState.addEventListener('change',state=>{
      const active=state==='active';
      setAppActive(active);
      if(active)return;
      cameraGeneration.current++;
      lookupGeneration.current++;
      lookupRequest.current?.abort();
      lookupRequest.current=null;
      nativeLookupActive.current=false;
      hasScannedRef.current=false;
      setNativeCameraClaimed(false);
      setNativeBusy(false);
      setNativeRetry(null);
      fallbackRouted.current=false;
    });
    return ()=>subscription.remove();
  },[]);

  const closeScanner=useCallback(()=>{
    if(isClosingRef.current)return;
    isClosingRef.current=true;
    cameraGeneration.current++;
    lookupGeneration.current++;
    lookupRequest.current?.abort();
    lookupRequest.current=null;
    setClosing(true);
    // A directly opened scanner may have no prior screen. Back is otherwise
    // synchronous and must not wait for the camera or for a barcode request.
    if(router.canGoBack())router.back();
    else router.replace('/(tabs)');
  },[router]);

  // Reset state when screen gains focus
  useFocusEffect(
    useCallback(() => {
      console.log('[BarcodeScanner] Screen focused → reset scan state');
      hasScannedRef.current = false;
      isClosingRef.current = false;
      setClosing(false);
      lookupGeneration.current++;
      if(Platform.OS==='web')setWebBusy(false);else{nativeLookupActive.current=false;setNativeCameraClaimed(false);setNativeBusy(false);setNativeRetry(null);fallbackRouted.current=false;}

      return () => {
        cameraGeneration.current++;lookupGeneration.current++;isClosingRef.current=true;lookupRequest.current?.abort();lookupRequest.current=null;
        console.log('[BarcodeScanner] Screen unfocused');
      };
    }, [])
  );

  /**
   * Perform lookup via Supabase edge function (lookup-barcode) and navigate.
   * Native retries transport failures here; the typed web route keeps its existing fallback.
   */
  const performLookupAndNavigate = useCallback(async (barcode: string) => {
    console.log('[BarcodeScanner] ========== PERFORMING LOOKUP ==========');
    console.log('[BarcodeScanner] Barcode:', barcode);
    console.log('[BarcodeScanner] Routing through edge function: lookup-barcode');

    const generation=lookupGeneration.current;
    const native=Platform.OS!=='web';
    const current=()=>generation===lookupGeneration.current&&isMountedRef.current&&!isClosingRef.current;
    if(native){if(nativeLookupActive.current)return;nativeLookupActive.current=true;setNativeCameraClaimed(true);setNativeRetry(null);setNativeBusy(true);}
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if(!current())return;
      if(Platform.OS==='web'&&!session?.access_token){hasScannedRef.current=false;setWebError(es?'Inicia sesión para buscar este producto.':'Sign in to look up this product.');return;}
      const token = session?.access_token;
      console.log('[BarcodeScanner] Auth token present:', !!token);

      const edgeFnUrl = `${SUPABASE_PROJECT_URL}/functions/v1/lookup-barcode`;
      console.log('[BarcodeScanner] Edge function URL:', edgeFnUrl);

      const sendLookup = async () => {
        const controller = new AbortController();
        lookupRequest.current=controller;
        const timeoutId=setTimeout(()=>controller.abort(),15000);
        try {
          return await fetch(edgeFnUrl,{
            method:'POST',
            headers:{'Content-Type':'application/json',...(token?{'Authorization':`Bearer ${token}`}:{})},
            body:JSON.stringify({barcode,review_capability:'label_confirmation_v1',...(native?{strict_scan:'v1',scan_beta_633:'v1',volume_scan:'v1',confirm_catalog_v1:'v1'}:{})}),
            signal:controller.signal,
          });
        } finally {clearTimeout(timeoutId);}
      };
      let response:Response;
      let retried=false;
      try {response=await sendLookup();}
      catch(error){
        if(!current())return;
        if(!native)throw error;
        retried=true;
        response=await sendLookup();
      }
      if(!current())return;
      if(native&&response.status>=502&&response.status<=504){
        // If the transport already retried, leave the next attempt to the user.
        if(!retried)response=await sendLookup();
      }
      if(!current())return;

      console.log('[BarcodeScanner] HTTP Status:', response.status);

      if (!response.ok) {
        if (response.status === 409 || response.status === 426) {
          const failure = await response.json().catch(() => null);
          if(!current() || !isMountedRef.current || isClosingRef.current)return;
          if (response.status === 426 || (failure?.status === 'update_required' && failure?.error === 'LOOKUP_REVIEW_UPDATE_REQUIRED')) {
            router.replace({ pathname: '/search-food-confirmation', params: { ...recoveryRouteContext(params), reason: 'update_required' } });
            return;
          }
          throw new Error(`HTTP error: ${response.status}`);
        }
        const errText = await response.text();
        console.error('[BarcodeScanner] Edge function error body:', errText);
        throw new Error(`HTTP error: ${response.status}`);
      }

      const result = await response.json();
      if(!current())return;
      console.log('[BarcodeScanner] Edge function result — found:', result.found, 'source:', result.source);

      if (native && result.source==='volume_catalog') {
        const product=scanPortionDetailsData(result.volume);
        if(!product)throw Error('Invalid measured catalog response');
        router.push({pathname:'/food-details',params:{...recoveryRouteContext(params),
          offData:JSON.stringify({...product,code:barcode}),source:'barcode',
        }});
        return;
      }

      // A found AI-only read is still a proposal. Never forward its nutrition, ID or unsigned evidence.
      // Existing alias collisions cannot be resolved by the current photo/manual flow.
      if (result.capture_status === 'ambiguous_existing' || result.capture_status === 'identity_reserved') {
        if (!current() || !isMountedRef.current || isClosingRef.current) return;
        router.replace({ pathname: '/search-food-confirmation', params: { ...recoveryRouteContext(params), reason: 'catalog_ambiguous' } });
        return;
      }
      // Present malformed flags are ambiguous contract data, not permission to use a proposal.
      const invalidConfirmationFlag = Object.prototype.hasOwnProperty.call(result, 'requires_label_confirmation')
        && typeof result.requires_label_confirmation !== 'boolean';
      if (result.requires_label_confirmation === true || invalidConfirmationFlag || (native&&result.source==='volume_off')) {
        if (!isMountedRef.current || isClosingRef.current) return;
        router.push({pathname:'/food-photo-capture',params:{
          ...recoveryRouteContext(params),barcode,
          ...(native&&(result.measured_review_v1===true||result.source==='volume_off')
            ? {type:'known_off',name:String(result.item?.name??''),brand:String(result.item?.brand??'')}
            : {type:'new_product',...(native?{scannerDiaryOnly:'1',openFrontCamera:'1'}:{})}),
          meal:mealType,date,mode,context,returnTo,mealId:myMealId || '',planId:planId || '',
        }});
        return;
      }

      if(native && result.found!==true && result.lookup_outcome!=='confirmed_missing')throw Error('Lookup unavailable');
      if (result.found) {
        // Always build synthetic offData from DB columns — single source of truth.
        // Preserve the server's explicit basis; legacy rows without one are per 100 g.
        const itemWithDefaults = {
          ...result.item,
          macros_per: result.item?.macros_per ?? '100g',
          name: result.item?.name || '',
        };
        const offData = buildSyntheticOffData(itemWithDefaults);

        console.log('[BarcodeScanner] ✅ PRODUCT FOUND via', result.source, '— building synthetic off_data from item (server nutrition basis preserved)');
        console.log('[BarcodeScanner] product_name resolved to:', offData?.product_name || offData?.generic_name || '(empty)');

        console.log('[BarcodeScanner] 🚀 Navigating to food-details');
        console.log('[BarcodeScanner] Context:', context);
        console.log('[BarcodeScanner] ReturnTo:', returnTo);

        if (!isMountedRef.current || isClosingRef.current) return;
        router.push({
          pathname: '/food-details',
          params: {
            offData: JSON.stringify(offData),
            meal: mealType,
            date: date,
            mode: mode,
            context: context,
            returnTo: returnTo,
            mealId: myMealId || '',
            planId: planId || '',
            source: 'barcode',
            food_item_id: result.item?.id || '',
          },
        });
      } else {
        console.log('[BarcodeScanner] ❌ PRODUCT NOT FOUND, requesting package front');

        if (!isMountedRef.current || isClosingRef.current) return;
        router.push({
          pathname: '/food-photo-capture',
          params: {
            barcode: barcode,
            type: 'new_product',
            ...(native?{scannerDiaryOnly:'1',openFrontCamera:'1'}:{}),
            ...(native&&result.measured_review_v1===true?{measuredRecovery:'1'}:{}),
            meal: mealType,
            date: date,
            mode: mode,
            context: context,
            returnTo: returnTo,
            mealId: myMealId || '',
            planId: planId || '',
          },
        });
      }
    } catch (error: any) {
      if (!current() || !isMountedRef.current || isClosingRef.current) return;
      console.error('[BarcodeScanner] ❌ LOOKUP ERROR:', error);
      if(native){setNativeRetry(barcode);return;}
      router.push({
        pathname: '/barcode-lookup',
        params: {
          barcode: barcode,
          meal: mealType,
          date: date,
          mode: mode,
          context: context,
          returnTo: returnTo,
          mealId: myMealId || '',
          planId: planId || '',
          error: error.message || 'Lookup failed',
        },
      });
    } finally {if(current()){if(native){nativeLookupActive.current=false;setNativeBusy(false);}else setWebBusy(false);lookupRequest.current=null;}}
  }, [router, mealType, date, mode, context, returnTo, myMealId, planId, es, params]);

  const packagePhotoAvailable=!params.itemId&&!params.planId&&(!params.mode||['diary','view'].includes(String(params.mode)))&&!['my_meals_builder','my-meals'].includes(String(params.context));
  const openPackageFront=useCallback(()=>{
    if(!packagePhotoAvailable||fallbackRouted.current||nativeLookupActive.current||isClosingRef.current||!isMountedRef.current)return;
    fallbackRouted.current=true;hasScannedRef.current=true;
    cameraGeneration.current++;setNativeCameraClaimed(true);
    router.push({pathname:'/food-photo-capture',params:{...recoveryRouteContext(params),type:'package_photo',openFrontCamera:'1'}});
  },[packagePhotoAvailable,params,router]);

  const handleBarCodeScanned=useCallback(({type,data,raw}:{type:string;data:string;raw?:string})=>{
    if(hasScannedRef.current||!isMountedRef.current||isClosingRef.current)return;
    const barcode=retailCameraCode(type,data)||gs1ProductGtin(type,raw??'')||gs1ProductGtin(type,data);
    if(!barcode){
      if(isAmazonInventoryBarcode(type,raw??data)||isAmazonInventoryBarcode(type,data))openPackageFront();
      return;
    }
    hasScannedRef.current=true;
    void performLookupAndNavigate(barcode);
  },[openPackageFront,performLookupAndNavigate]);

  const searchAfterFailure=()=>{
    if(!nativeRetry||fallbackRouted.current||nativeLookupActive.current||isClosingRef.current||!isMountedRef.current)return;
    fallbackRouted.current=true;cameraGeneration.current++;
    router.push({pathname:'/food-search',params:recoveryRouteContext(params)});
  };
  const submitWebBarcode=()=>{
    if(hasScannedRef.current||isClosingRef.current||!isMountedRef.current)return;
    const barcode=packageBarcodeInput(webBarcode);
    if(!barcode){setWebError(es?'Ingresa los 8, 12, 13 o 14 dígitos del código del paquete.':'Enter the package code: 8, 12, 13 or 14 digits.');return;}
    hasScannedRef.current=true;setWebError('');setWebBusy(true);
    void performLookupAndNavigate(barcode);
  };
  // SDK54 web camera scanning supports QR only, not product EAN/UPC barcodes.
  // This entry does the same lookup first; camera permission waits until package photos.
  if(Platform.OS==='web')return (
    <SafeAreaView style={[styles.container,{backgroundColor:isDark?colors.backgroundDark:colors.background}]} edges={['top']}>
      <View style={[styles.permissionContainer,{gap:16}]}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={es?'Atrás':'Back'} onPress={closeScanner}>
          <Text style={{color:isDark?colors.textDark:colors.text}}>{es?'Atrás':'Back'}</Text>
        </TouchableOpacity>
        <Text style={[styles.permissionTitle,{color:isDark?colors.textDark:colors.text}]}>{es?'Ingresa el código del paquete':'Enter the package barcode'}</Text>
        <Text style={[styles.permissionText,{color:isDark?colors.textSecondaryDark:colors.textSecondary}]}>{es?'En esta versión web, escribe el número bajo el código de barras. Primero buscaremos el producto; si no aparece, podrás fotografiar el empaque.':'In this web version, type the number beneath the barcode. We will look up the product first; if it is not found, you can photograph the package.'}</Text>
        <TextInput accessibilityLabel={es?'Código de barras del paquete':'Package barcode'} value={webBarcode} onChangeText={setWebBarcode}
          keyboardType="number-pad" inputMode="numeric" maxLength={14} editable={!webBusy} onSubmitEditing={submitWebBarcode}
          style={{width:'100%',maxWidth:420,borderWidth:1,borderColor:colors.primary,borderRadius:12,padding:16,color:isDark?colors.textDark:colors.text}}/>
        {!!webError&&<Text accessibilityRole="alert" style={{color:isDark?colors.textDark:colors.text}}>{webError}</Text>}
        <TouchableOpacity accessibilityRole="button" accessibilityState={{disabled:webBusy}} disabled={webBusy} style={[styles.permissionButton,{backgroundColor:colors.primary,opacity:webBusy?0.5:1}]} onPress={submitWebBarcode}>
          <Text style={styles.permissionButtonText}>{es?'Buscar producto':'Look up product'}</Text>
        </TouchableOpacity>
        {webBusy&&<ActivityIndicator/>}
      </View>
    </SafeAreaView>
  );

  const nativeClose=(dark:boolean)=>(<TouchableOpacity
    testID="barcode-scanner-close"
    accessibilityRole="button"
    accessibilityLabel={es?'Cerrar escáner':'Close barcode scanner'}
    hitSlop={8}
    style={[styles.closeButton,dark?styles.darkCloseButton:styles.lightCloseButton]}
    onPress={closeScanner}
  >
    <IconSymbol ios_icon_name="xmark" android_material_icon_name="close" size={28} color={dark?'#FFFFFF':colors.text}/>
  </TouchableOpacity>);

  // Show loading while checking permissions
  if (!permission) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]} edges={['top']}>
        {nativeClose(false)}
        <View style={styles.loadingContainer}>
          <Text style={[styles.loadingText, { color: isDark ? colors.textDark : colors.text }]}>
            {t('barcodeScanner.checkingPermissions')}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  // Undetermined: allow leaving instead of forcing the permission prompt.
  if (permission.status === 'undetermined') {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]} edges={['top', 'bottom']}>
        {nativeClose(false)}
        <View style={styles.permissionContainer}>
          <IconSymbol
            ios_icon_name="camera.fill"
            android_material_icon_name="camera_alt"
            size={72}
            color={colors.primary}
          />
          <Text style={[styles.permissionTitle, { color: isDark ? colors.textDark : colors.text }]}>
            {t('barcodeScanner.cameraAccess')}
          </Text>
          <Text style={[styles.permissionText, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
            {t('barcodeScanner.cameraAccessDesc')}
          </Text>
          <TouchableOpacity
            style={[styles.permissionButton, { backgroundColor: colors.primary }]}
            onPress={() => {
              console.log('[BarcodeScanner] Continue pressed — requesting camera permission');
              requestPermission();
            }}
          >
            <Text style={styles.permissionButtonText}>{t('barcodeScanner.continue')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // Denied: camera access was refused — guide user to Settings
  if (!permission.granted) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <TouchableOpacity testID="barcode-scanner-close" accessibilityRole="button"
            accessibilityLabel={es?'Cerrar escáner':'Close barcode scanner'} hitSlop={8} onPress={closeScanner}>
            <IconSymbol
              ios_icon_name="chevron.left"
              android_material_icon_name="arrow-back"
              size={24}
              color={isDark ? colors.textDark : colors.text}
            />
          </TouchableOpacity>
          <Text style={[styles.title, { color: isDark ? colors.textDark : colors.text }]}>
            {t('barcodeScanner.title')}
          </Text>
          <View style={{ width: 24 }} />
        </View>

        <View style={styles.permissionContainer}>
          <IconSymbol
            ios_icon_name="camera.fill"
            android_material_icon_name="camera_alt"
            size={72}
            color={isDark ? colors.textSecondaryDark : colors.textSecondary}
          />
          <Text style={[styles.permissionTitle, { color: isDark ? colors.textDark : colors.text }]}>
            {t('barcodeScanner.cameraAccessRequired')}
          </Text>
          <Text style={[styles.permissionText, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
            {t('barcodeScanner.cameraAccessDeniedDesc')}
          </Text>
          <TouchableOpacity
            style={[styles.permissionButton, { backgroundColor: colors.primary }]}
            onPress={() => {
              console.log('[BarcodeScanner] Open Settings pressed');
              Linking.openURL('app-settings:');
            }}
          >
            <Text style={styles.permissionButtonText}>{t('barcodeScanner.openSettings')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // A full-screen modal stays mounted underneath Food Details. Do not keep
  // its native camera session alive under that modal or during a lookup.
  const cameraLease=cameraGeneration.current;
  const showCamera=isFocused&&appActive&&!closing&&!nativeCameraClaimed;
  return (
    <SafeAreaView style={[styles.container, { backgroundColor: '#000000' }]} edges={['top']}>
      <View style={styles.cameraContainer}>
        {showCamera&&<CameraView
          pointerEvents="none"
          style={styles.camera}
          facing="back"
          barcodeScannerSettings={{
            barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'itf14', 'code128', 'code39', 'code93', 'datamatrix', 'qr'],
          }}
          onBarcodeScanned={event=>{
            if(cameraLease!==cameraGeneration.current ||
              (AppState.currentState!=null&&AppState.currentState!=='active'))return;
            void handleBarCodeScanned(event);
          }}
        />}

        {/* The decorative overlay never competes with the close control. */}
        <View style={styles.overlay} pointerEvents="box-none">
          <View style={styles.overlayTop} pointerEvents="none" />

          {/* Middle with scanning frame */}
          <View style={styles.overlayMiddle} pointerEvents="none">
            <View style={styles.overlayLeft} />
            <View style={styles.scanFrame}>
              <View style={[styles.corner, styles.cornerTopLeft]} />
              <View style={[styles.corner, styles.cornerTopRight]} />
              <View style={[styles.corner, styles.cornerBottomLeft]} />
              <View style={[styles.corner, styles.cornerBottomRight]} />
            </View>
            <View style={styles.overlayRight} />
          </View>

          {/* Bottom overlay with instructions */}
          <View style={styles.overlayBottom} pointerEvents="box-none">
            <View style={styles.instructionsContainer} pointerEvents="box-none">
              <Text style={styles.instructionsText}>
                {!nativeBusy&&!nativeRetry&&t('barcodeScanner.alignBarcode')}
              </Text>
              <Text style={styles.instructionsSubtext}>
                {nativeBusy?(es?'Buscando producto…':'Looking up product…'):nativeRetry?(es?'No pudimos completar la búsqueda.':'We couldn’t complete the lookup.'):t('barcodeScanner.autoScanned')}
              </Text>
              {nativeBusy&&<ActivityIndicator color="#FFFFFF"/>}
              {!nativeBusy&&!!nativeRetry&&packagePhotoAvailable&&<TouchableOpacity testID="barcode-package-photo" accessibilityRole="button" onPress={openPackageFront} style={styles.searchByName}>
                <Text style={styles.instructionsSubtext}>{es?'Tomar foto del frente':'Take a photo of the front'}</Text>
              </TouchableOpacity>}
              {!nativeBusy&&!!nativeRetry&&<TouchableOpacity testID="barcode-search-by-name" accessibilityRole="button" onPress={searchAfterFailure} style={styles.searchByName}>
                <Text style={styles.instructionsSubtext}>{es?'Buscar alimento por nombre':'Search by food name'}</Text>
              </TouchableOpacity>}
              {nativeRetry&&!nativeBusy&&<TouchableOpacity accessibilityRole="button" onPress={()=>{if(fallbackRouted.current||nativeLookupActive.current||isClosingRef.current)return;void performLookupAndNavigate(nativeRetry);}}>
                <Text style={styles.instructionsText}>{t('common.tryAgain')}</Text>
              </TouchableOpacity>}
            </View>
          </View>
        </View>
        {isFocused&&nativeClose(true)}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  loadingText: {
    fontSize: 16,
    fontWeight: '600',
    marginTop: spacing.lg,
    textAlign: 'center',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingTop: Platform.OS === 'android' ? spacing.lg : 0,
    paddingBottom: spacing.md,
  },
  title: {
    ...typography.h3,
    flex: 1,
    textAlign: 'center',
  },
  permissionContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  permissionTitle: {
    ...typography.h2,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
    textAlign: 'center',
  },
  permissionText: {
    ...typography.body,
    textAlign: 'center',
    marginBottom: spacing.xl,
  },
  permissionButton: {
    borderRadius: borderRadius.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    marginBottom: spacing.md,
  },
  permissionButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  cameraContainer: {
    flex: 1,
    position: 'relative',
  },
  camera: {
    flex: 1,
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'transparent',
  },
  overlayTop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  closeButton: {
    position: 'absolute',
    left: spacing.md,
    width: 52,
    height: 52,
    zIndex: 2,
    elevation: 2,
    borderRadius: borderRadius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  darkCloseButton: {
    top: Platform.OS === 'android' ? spacing.lg : spacing.md,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  lightCloseButton: {
    top: Platform.OS === 'android' ? spacing.xxl : spacing.xl,
    backgroundColor: colors.background,
  },
  overlayMiddle: {
    flexDirection: 'row',
    height: 250,
  },
  overlayLeft: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  scanFrame: {
    width: 280,
    height: 250,
    position: 'relative',
  },
  corner: {
    position: 'absolute',
    width: 40,
    height: 40,
    borderColor: '#FFFFFF',
    borderWidth: 4,
  },
  cornerTopLeft: {
    top: 0,
    left: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderTopLeftRadius: borderRadius.lg,
  },
  cornerTopRight: {
    top: 0,
    right: 0,
    borderLeftWidth: 0,
    borderBottomWidth: 0,
    borderTopRightRadius: borderRadius.lg,
  },
  cornerBottomLeft: {
    bottom: 0,
    left: 0,
    borderRightWidth: 0,
    borderTopWidth: 0,
    borderBottomLeftRadius: borderRadius.lg,
  },
  cornerBottomRight: {
    bottom: 0,
    right: 0,
    borderLeftWidth: 0,
    borderTopWidth: 0,
    borderBottomRightRadius: borderRadius.lg,
  },
  overlayRight: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  overlayBottom: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  searchByName: { minHeight:44, justifyContent:'center', paddingHorizontal:12 },
  instructionsContainer: {
    alignItems: 'center',
  },
  instructionsText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '600',
    textAlign: 'center',
    marginBottom: spacing.xs,
  },
  instructionsSubtext: {
    color: 'rgba(255, 255, 255, 0.8)',
    fontSize: 14,
    textAlign: 'center',
  },
});
