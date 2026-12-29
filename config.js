// Lunchbox settings. Edit these values, then commit.
//
// SUPABASE_URL and SUPABASE_ANON_KEY come from your Supabase project:
//   Project Settings > API Keys. The publishable key is designed to be public;
//   your data is protected by the sign-in and the rules in supabase/schema.sql
//   (each person only ever sees their own lunches, recipes and check-ins).
// Leave them empty to run in demo mode (saved on this device only).

window.LUNCHBOX_CONFIG = {
  SUPABASE_URL: "https://zidhwrlcnzclaqkekyrl.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_6ikEp27M9AhW_vOCfdtaPA_zOv3tMKb",

  APP_NAME: "Lunchbox",

  // Plan lunches for Monday to Friday only, or every day.
  INCLUDE_WEEKENDS: false,

  // How long the snack button asks you to wait before deciding.
  CRAVING_WAIT_MINUTES: 10
};
