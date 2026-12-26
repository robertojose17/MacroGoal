// Prepare existing clear-macro-path Lovable repository only. No deployment, package install, or external requests.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const archive=path.dirname(fileURLToPath(import.meta.url));
const target=path.resolve(process.argv[2]??'.');
const dry=process.argv.includes('--dry-run');
const patches={
  "index.html": [
    [
      "Macro Goal — Calorie &amp; Macro Tracking for iPhone",
      "Macro Goal — Calorie &amp; Macro Tracker for iPhone and Android"
    ],
    [
      "Track calories and macros, log foods with AI estimates and barcode tools, and explore recipes and AI nutrition coaching. Download Macro Goal for iPhone.",
      "Track calories, protein, carbs and fat. Log food, scan barcodes and explore recipes, meal planning and optional AI nutrition tools. For iPhone and Android."
    ],
    [
      "</head>",
      " <script type=\"application/ld+json\">{\"@context\":\"https://schema.org\",\"@type\":\"SoftwareApplication\",\"@id\":\"https://clear-macro-path.lovable.app/#macro-goal-app\",\"name\":\"Macro Goal\",\"url\":\"https://clear-macro-path.lovable.app/\",\"applicationCategory\":\"HealthApplication\",\"operatingSystem\":\"iOS, Android\",\"description\":\"Macro Goal helps adults track food, understand daily calorie and macronutrient totals, and build a nutrition routine. It is available for iPhone and Android, free to download, with optional Premium subscriptions.\",\"installUrl\":[\"https://apps.apple.com/us/app/macro-goal/id6755788871\",\"https://play.google.com/store/apps/details?id=com.robertojose.macrogoal\"],\"inLanguage\":[\"en\",\"es\"],\"featureList\":[\"Calorie and macronutrient tracking\",\"Food diary and barcode scanner\",\"Recipes and meal planning\",\"Optional Premium AI meal estimates and nutrition coaching\"]}</script>\n</head>"
    ],
    [
      "<body><div id=\"root\"></div>",
      "<body><noscript><main style=\"max-width:760px;margin:2rem auto;padding:1rem;font:1rem/1.6 system-ui,sans-serif\"><h1>Macro Goal — Calorie and Macro Tracker</h1><p>Track daily calories, protein, carbohydrates and fat. Search for foods, log meals and scan barcodes. Explore recipes and meal-planning tools, with optional Premium AI meal estimates and coaching. Free to download.</p><p><a href=\"https://apps.apple.com/us/app/macro-goal/id6755788871\">iPhone: App Store</a> · <a href=\"https://play.google.com/store/apps/details?id=com.robertojose.macrogoal\">Android: Google Play</a></p><p><a href=\"/guides/macro-tracker.html\">Calorie and macro tracker guide</a> · <a lang=\"es\" href=\"/es/guias/contador-macros.html\">Guía de calorías y macros</a></p></main></noscript><div id=\"root\"></div>"
    ]
  ],
  "src/lib/site.ts": [
    [
      "export const APP_STORE_URL = \"https://apps.apple.com/us/app/macro-goal/id6755788871\";",
      "export const APP_STORE_URL = \"https://apps.apple.com/us/app/macro-goal/id6755788871\";\nexport const GOOGLE_PLAY_URL = \"https://play.google.com/store/apps/details?id=com.robertojose.macrogoal\";"
    ]
  ],
  "src/lib/page-meta.tsx": [
    [
      "Macro Goal — Calorie & Macro Tracking for iPhone",
      "Macro Goal — Calorie & Macro Tracker for iPhone and Android"
    ],
    [
      "Track calories and macros, log foods with AI estimates and barcode tools, and explore recipes and AI nutrition coaching. Download Macro Goal for iPhone.",
      "Track calories, protein, carbs and fat. Log food, scan barcodes and explore recipes, meal planning and optional AI nutrition tools. For iPhone and Android."
    ],
    [
      "Macro Goal — Seguimiento de calorías y macros para iPhone",
      "Macro Goal — Contador de calorías y macros para iPhone y Android"
    ],
    [
      "Registra calorías y macros, añade alimentos con estimaciones de IA y códigos de barras, y explora recetas y el coach de nutrición con IA. Descarga Macro Goal para iPhone.",
      "Registra calorías, proteína, carbohidratos y grasas. Escanea códigos, planifica comidas y explora funciones opcionales de IA. Para iPhone y Android."
    ]
  ],
  "src/lib/landing-copy.ts": [
    [
      "Your nutrition, in one place. Start with Macro Goal for iPhone.",
      "Your nutrition, in one place. Start with Macro Goal for iPhone or Android."
    ],
    [
      "Tu nutrición, en un solo lugar. Empieza con Macro Goal para iPhone.",
      "Tu nutrición, en un solo lugar. Empieza con Macro Goal para iPhone o Android."
    ]
  ],
  "src/components/DownloadLink.tsx": [
    [
      "import { Apple } from \"lucide-react\";",
      "import { Apple, Smartphone } from \"lucide-react\";"
    ],
    [
      "import { APP_STORE_URL } from \"@/lib/site\";",
      "import { APP_STORE_URL, GOOGLE_PLAY_URL } from \"@/lib/site\";"
    ],
    [
      "export default function DownloadLink({ className = \"\" }: { className?: string }) {\n  const { language } = useLanguage();\n  return <Button asChild variant=\"hero\" className={`h-auto min-h-12 rounded-lg px-5 py-3 text-sm sm:text-base whitespace-normal text-center ${className}`}><a href={APP_STORE_URL}><Apple aria-hidden=\"true\" />{language === \"en\" ? \"Download on the App Store\" : \"Descargar en el App Store\"}</a></Button>;\n}",
      "export default function DownloadLink({ className = \"\", platform }: { className?: string; platform?: \"ios\" | \"android\" }) {\n  const { language } = useLanguage();\n  const selected = platform ?? (typeof navigator !== \"undefined\" && /Android/i.test(navigator.userAgent) ? \"android\" : \"ios\");\n  const android = selected === \"android\";\n  return <Button asChild variant=\"hero\" className={`h-auto min-h-12 rounded-lg px-5 py-3 text-sm sm:text-base whitespace-normal text-center ${className}`}><a href={android ? GOOGLE_PLAY_URL : APP_STORE_URL}>{android ? <Smartphone aria-hidden=\"true\" /> : <Apple aria-hidden=\"true\" />}{android ? (language === \"en\" ? \"Get it on Google Play\" : \"Descargar en Google Play\") : (language === \"en\" ? \"Download on the App Store\" : \"Descargar en el App Store\")}</a></Button>;\n}\nexport function DownloadLinks(){return <div className=\"flex flex-wrap gap-3 justify-center\"><DownloadLink platform=\"ios\"/><DownloadLink platform=\"android\"/></div>;}"
    ]
  ],
  "src/components/sections/Hero.tsx": [
    [
      "import DownloadLink from \"@/components/DownloadLink\";",
      "import { DownloadLinks } from \"@/components/DownloadLink\";"
    ],
    [
      "<DownloadLink/>",
      "<DownloadLinks/>"
    ]
  ],
  "src/components/sections/CTA.tsx": [
    [
      "import DownloadLink from \"@/components/DownloadLink\";",
      "import { DownloadLinks } from \"@/components/DownloadLink\";"
    ],
    [
      "<DownloadLink/>",
      "<DownloadLinks/>"
    ]
  ],
  "src/pages/Index.tsx": [
    [
      "import Footer from \"@/components/sections/Footer\";",
      "import Footer from \"@/components/sections/Footer\";\nimport { useLanguage } from \"@/lib/language\";"
    ],
    [
      "export default function Index(){return <><Navbar/><main id=\"main-content\"><Hero/><Features/><AppPreview/><CTA/></main><Footer/></>}",
      "export default function Index(){const {language}=useLanguage();return <><Navbar/><main id=\"main-content\"><Hero/><Features/><AppPreview/><section className=\"site-container py-8\"><h2 className=\"font-display text-2xl font-bold mb-3\">{language===\"es\"?\"Aprende a registrar tus macros\":\"Learn to track your macros\"}</h2><div className=\"flex flex-wrap gap-5 text-primary\"><a href=\"/guides/macro-tracker.html\" lang=\"en\" className=\"underline py-3\">Calorie &amp; macro tracker guide</a><a href=\"/es/guias/contador-macros.html\" lang=\"es\" className=\"underline py-3\">Guía de calorías y macros</a></div></section><CTA/></main><Footer/></>}"
    ]
  ]
};
const files=[
  "public/guides/macro-tracker.html",
  "public/es/guias/contador-macros.html",
  "public/robots.txt",
  "public/sitemap.xml"
];
const originals={};
const replacements={};
for(const [rel,edits] of Object.entries(patches)){
 const dest=path.join(target,rel);
 if(!fs.existsSync(dest))throw new Error('Wrong target: missing '+rel);
 const initial=fs.readFileSync(dest,'utf8'); originals[rel]=initial;
 if(rel==='index.html' && !initial.includes('https://clear-macro-path.lovable.app/'))throw new Error('Wrong site');
 let next=initial;
 for(const [from,to] of edits){
   if(!next.includes(from))throw new Error('Source differs; review and rebase manually: '+rel+' '+from.slice(0,100));
   next=next.split(from).join(to);
 }
 replacements[rel]=next;
}
for(const rel of files){
 if(!fs.existsSync(path.join(archive,rel)))throw new Error('Missing static asset '+rel);
 const dest=path.join(target,rel);
 if(fs.existsSync(dest)){
  const txt=fs.readFileSync(dest,'utf8');
  if(rel==='public/robots.txt'&&!/^User-agent: \*\r?\nAllow: \/\r?\nSitemap: https:\/\/clear-macro-path\.lovable\.app\/sitemap\.xml\r?\n?$/.test(txt))throw new Error('Existing robots policy changed; review manually');
  if(rel==='public/sitemap.xml' && (txt.match(/<url>/g)?.length!==1 || !txt.includes('<loc>https://clear-macro-path.lovable.app/</loc>')))throw new Error('Existing sitemap changed; merge manually');
  if(!['public/robots.txt','public/sitemap.xml'].includes(rel))throw new Error('Refusing to overwrite existing '+rel);
 }
 replacements[rel]=fs.readFileSync(path.join(archive,rel),'utf8');
}
console.log(dry?'Dry run verified, no files written.':'Verified all source preconditions.');
console.log(Object.keys(replacements).join('\n'));
if(!dry){
 for(const [rel,content] of Object.entries(replacements)){
  const dest=path.join(target,rel);
  fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,content);
 }
 console.log('Overlay prepared; no deployment done. Review git diff and run target build/test before publishing existing official site.');
}
