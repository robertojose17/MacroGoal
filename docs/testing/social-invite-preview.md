# Social invitation: preview and release verification

The app sends one bilingual-brand URL. Its public static page exposes Open Graph
metadata and the existing Macro Goal app icon. The device route is independent of
the sender: Android opens Google Play, iPhone/iPad opens App Store, and other
devices can choose. The static buttons still work when JavaScript is disabled.
The serving domain gets only the ordinary web request; no invite or user ID is
attached. Existing affiliate or subscription configuration is not used.

Before queuing any new iOS or Android build that sends this URL, deploy and verify
these specific static files on the existing Macro Goal web host. Both
`https://macro-goal.expo.app/invite/en.html?choose=1` and
`https://macro-goal.expo.app/invite/es.html?choose=1` must show the expected page,
not the SPA fallback. Verify each HTML response contains its locale's metadata
and that the linked app icon returns an image. Do not treat a generic HTTP 200
as evidence that the files were deployed.

On the next approved build, use Social → Friends and the Feed invite. Check the
native share sheet and actually send a single test invitation to an opted-in
recipient via Messages and WhatsApp. Tap the result from an iPhone and Android
(including an Android recipient of an iPhone share). A service may show the
literal URL even if preview metadata is correct. Verify actual app appearance
before promising that the operating system's preview glyph is replaced.
