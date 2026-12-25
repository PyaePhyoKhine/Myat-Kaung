export function returnSavedNotice(kind: "sales" | "purchases"): string {
  if (kind === "sales") {
    return "အရောင်းပြန်အမ်း voucher သိမ်းပြီးပါပြီ။ ပစ္စည်းကို ပြန်ရောင်းနိုင်သောလက်ကျန်အဖြစ် FIFO အလွှာထဲ ပြန်ထည့်သည်။";
  }
  return "အဝယ်ပြန်အမ်း voucher သိမ်းပြီးပါပြီ။ ပြန်ပို့သောပစ္စည်းကို ကုန်လက်ကျန်မှ နှုတ်ပြီး ပေးရန်လျှော့ခြင်း သို့မဟုတ် ငွေပြန်အမ်းခြင်းဖြင့် မှတ်သည်။";
}

export function returnStockEffect(kind: "sales" | "purchases"): string {
  return kind === "sales" ? "ပြန်ရောင်းနိုင်သောလက်ကျန်သို့ ပြန်ဝင်မည်" : "ကုန်လက်ကျန်မှ နှုတ်မည်";
}
