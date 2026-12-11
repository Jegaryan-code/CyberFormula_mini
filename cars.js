const CARSPECS = [
  { image: "1. SUGO/asurada_gsx.webp", acceleration: 4.8, handling: 0.7, hasAero: false, hasBoost: true, turn: "none", driver: "Kazami"},
  { image: "1. SUGO/Asurada_GSX_Rally.webp", acceleration: 4.8, handling: 0.7 , hasAero: false, hasBoost: true, turn: "none", driver: "Kazami"},
  
  { image: "1. SUGO/Super_Asurada_01.webp", acceleration: 5.1, handling: 0.8 , hasAero: true, hasBoost: true, turn: "none", driver: "Kazami"},
  { image: "1. SUGO/S-Asurada-AKF-11.webp", acceleration: 5.25, handling: 0.7 , hasAero: true, hasBoost: true, turn: "none", driver: "Kazami"},
  { image: "1. SUGO/n-Asurada_AKF-0_G.webp", acceleration: 5.3, handling: 0.7 , hasAero: true, hasBoost: true, turn: "lift", driver: "Kazami"},
  { image: "1. SUGO/n-Asurada_AKF-0_G_A.webp", acceleration: 5.0, handling: 0.7 , hasAero: false, hasBoost: true, turn: "lift", driver: "Asuka"},
  { image: "1. SUGO/Vision-Asurada.webp", acceleration: 5.2, handling: 0.7 , hasAero: true, hasBoost: true, turn: "lift", driver: "Kazami"},
  
  { image: "1. SUGO/Garland.webp", acceleration: 5.25, handling: 0.8 , hasAero: false, hasBoost: false, turn: "none", driver: "Kazami"},
  { image: "1. SUGO/Garland_B.webp", acceleration: 5.2, handling: 0.8 , hasAero: false, hasBoost: false, turn: "none", driver: "Henri"},

  { image: "2. AOI/Fire Superion_GTR.webp", acceleration: 4.8, handling: 0.7 , hasAero: false, hasBoost: true, turn: "none", driver: "Shinjo"},
  { image: "2. AOI/Ex-Superion_ZA-8_B.webp", acceleration: 5.0, handling: 0.75 , hasAero: true, hasBoost: true, turn: "none", driver: "Shinjo"},
  
  { image: "2. AOI/Stealth Jaguar Z-7.webp", acceleration: 4.7, handling: 0.7 , hasAero: false, hasBoost: false, turn: "none", driver: "Kaga"},
  { image: "2. AOI/Stealth Jaguar Z-7B.webp", acceleration: 4.75, handling: 0.75 , hasAero: false, hasBoost: false, turn: "none", driver: "Kaga"},

  { image: "2. AOI/Ex-Superion_ZA-10.webp", acceleration: 5.1, handling: 0.8 , hasAero: true, hasBoost: true, turn: "none", driver: "Kaga"},
  { image: "2. AOI/Ogre.webp", acceleration: 5.35, handling: 0.95 , hasAero: true, hasBoost: true, turn: "mirage", driver: "Kaga"},
  
  { image: "2. AOI/Al-Zard NP-1.webp", acceleration: 5.2, handling: 0.75 , hasAero: true, hasBoost: true, turn: "none", driver: "Phil"},
  { image: "2. AOI/Al-Zard NP-1_B.webp", acceleration: 5.1, handling: 0.75 , hasAero: true, hasBoost: true, turn: "none", driver: "Kaga"},  
  { image: "2. AOI/Al-Zard NP-1_S.webp", acceleration: 5.1, handling: 0.75 , hasAero: true, hasBoost: true, turn: "none", driver: "Nagumo"},
  { image: "2. AOI/Al-Zard NP-2.webp", acceleration: 5.25, handling: 0.75 , hasAero: true, hasBoost: true, turn: "special", driver: "Shinjo"},

  { image: "2. AOI/EX-zard_ZA-11.webp", acceleration: 5.3, handling: 0.8 , hasAero: true, hasBoost: true, turn: "special", driver: "Shiba"},  
  { image: "2. AOI/EX-zard_ZA-11_B.webp", acceleration: 5.3, handling: 0.8 , hasAero: true, hasBoost: true, turn: "special", driver: "Shinjo"},
  { image: "2. AOI/EX-zard_ZA-11_C.webp", acceleration: 5.3, handling: 0.8 , hasAero: true, hasBoost: true, turn: "special", driver: "Kaga"},
  
  { image: "2. AOI/Ex-Superion_ZA-8.webp", acceleration: 5.0, handling: 0.88 , hasAero: true, hasBoost: true, turn: "none", driver: "Shoemach"},
  { image: "3. UNION SAVIOR/Knight_Saber.webp", acceleration: 4.9, handling: 0.82 , hasAero: false, hasBoost: false, turn: "none", driver: "Shoemach"},
  
  { image: "3. UNION SAVIOR/Issuxark_00-X.webp", acceleration: 4.7, handling: 0.8 , hasAero: false, hasBoost: true, turn: "none", driver: "Randoll"},
  { image: "3. UNION SAVIOR/Issuxark_00-X3_II.webp", acceleration: 5.0, handling: 0.8 , hasAero: false, hasBoost: true, turn: "special", driver: "Randoll"},
  { image: "3. UNION SAVIOR/Issuxark_00-X3_II_B.webp", acceleration: 5.0, handling: 0.8 , hasAero: false, hasBoost: true, turn: "none", driver: "Shinjo"},
  { image: "3. UNION SAVIOR/Issuxark_00-X3_II_B.webp", acceleration: 5.1, handling: 0.8 , hasAero: false, hasBoost: true, turn: "special", driver: "Sera"},
  
  { image: "4. STORMZENDER/Stil_HG-161.webp", acceleration: 4.8, handling: 0.95 , hasAero: false, hasBoost: false, turn: "none", driver: "Heinel"},
  { image: "4. STORMZENDER/Stil_HG-162.webp", acceleration: 4.8, handling: 0.95 , hasAero: false, hasBoost: false, turn: "none", driver: "Gudelhian"},
  { image: "4. STORMZENDER/Stil_HG-164.webp", acceleration: 4.9, handling: 0.95 , hasAero: false, hasBoost: false, turn: "none", driver: "Heinel"},
  { image: "4. STORMZENDER/Stil_HG-165.webp", acceleration: 4.9, handling: 0.95 , hasAero: false, hasBoost: false, turn: "none", driver: "Gudelhian"},
  { image: "4. STORMZENDER/SPIEGEL_HP-022.webp", acceleration: 5.0, handling: 0.95 , hasAero: true, hasBoost: false, turn: "special", driver: "Gudelhian"}, 
  { image: "4. STORMZENDER/SPIEGEL_HP-022_2.webp", acceleration: 5.05, handling: 0.95 , hasAero: true, hasBoost: false, turn: "special", driver: "Luisa"},  
  { image: "4. STORMZENDER/SPIEGEL_HP-022_B.webp", acceleration: 5.0, handling: 0.95 , hasAero: false, hasBoost: false, turn: "none", driver: "Heinel"}, 
  
  { image: "5. MISSING LINK/MISSIONNEL_VR-4.webp", acceleration: 4.7, handling: 0.7 , hasAero: false, hasBoost: false, turn: "none", driver: "Bootsvorz"},  
  { image: "5. MISSING LINK/STRATMISSIONNEL_MS-3.webp", acceleration: 4.8, handling: 0.8 , hasAero: false, hasBoost: false, turn: "none", driver: "Bootsvorz"},
  { image: "5. MISSING LINK/STRATMISSIONNEL_MS-3B.webp", acceleration: 4.9, handling: 0.6 , hasAero: false, hasBoost: false, turn: "special", driver: "Leon"},
  { image: "5. MISSING LINK/STRATMISSIONNEL_MS-3B.webp", acceleration: 5.0, handling: 0.8 , hasAero: false, hasBoost: false, turn: "special", driver: "Henri"},
  { image: "5. MISSING LINK/Asurada_GST.webp", acceleration: 4.8, handling: 0.8 , hasAero: false, hasBoost: false, turn: "none", driver: "Osamu"},  
  
  { image: "6. OTHERS SINGLE RACER/Albatrander_602.webp", acceleration: 4.65, handling: 0.7 , hasAero: false, hasBoost: false, turn: "none", driver: "Otomo", teamLogo: "team/single/DDT.webp"},
  { image: "6. OTHERS SINGLE RACER/EL-CONDOL_B-15.webp", acceleration: 4.7, handling: 0.75 , hasAero: false, hasBoost: false, turn: "none", driver: "Lopes", teamLogo: "team/single/AGS_Insignia.webp"},
  { image: "6. OTHERS SINGLE RACER/SILENT_SCREAMER-β.webp", acceleration: 4.7, handling: 0.7 , hasAero: false, hasBoost: false, turn: "none", driver: "Heinel", teamLogo: "team/single/SGM.webp"},
  { image: "6. OTHERS SINGLE RACER/Stampede_RS.webp", acceleration: 4.7, handling: 0.7 , hasAero: false, hasBoost: false, turn: "none", driver: "Gudelhian", teamLogo: "team/single/Star_Stampede.webp"},
  { image: "6. OTHERS SINGLE RACER/Advanced_Phoenix.webp", acceleration: 5.2, handling: 0.75 , hasAero: true, hasBoost: true, turn: "comet", driver: "Toma",teamLogo: "team/single/Phoenix.webp"},
  { image: "6. OTHERS SINGLE RACER/Advanced_Phoenix.webp", acceleration: 5.3, handling: 0.85 , hasAero: true, hasBoost: true, turn: "comet_evo", driver: "Toma", teamLogo: "team/single/Phoenix.webp"}
];








