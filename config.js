// JobLevel backend ayarlari.
// Supabase: Project Settings -> API bolmesinden goturun.
//
// "Project URL" ve "anon public" acari brauzer ucun nezerde tutulub, onlari burada
// saxlamaq tehlukesizdir (melumatlari verilenler bazasindaki RLS qaydalari qoruyur).
// "service_role" acarini HEC VAXT bu fayla yazmayin.
window.BL_CONFIG = {
  SUPABASE_URL: "https://rawovhrtbcnrrwjrigve.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_YuHRbO6Pv5ItTv47nlpGpw_O8e1scnb",

  // Avtomatik AI duymesi ("Muracieti hazirla (AI)"). AI API balansi ve
  // prepare-application funksiyasi qurulanda true edin. false olanda yalniz pulsuz
  // "AI ucun kopyala" duymesi gorunur.
  AI_ENABLED: false
};
