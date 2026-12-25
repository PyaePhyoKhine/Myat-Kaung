export function passwordPolicyError(password: string, email?: string): string | null {
  if (password.length < 8) return "စကားဝှက် အနည်းဆုံး ၈ လုံး လိုအပ်သည်";
  if (password.length > 200 || Buffer.byteLength(password) > 72) return "စကားဝှက် ရှည်လွန်းသည်";
  if (email && password.toLowerCase() === email.trim().toLowerCase()) {
    return "စကားဝှက်ကို email နဲ့ မတူအောင် ထားပါ";
  }
  return null;
}
