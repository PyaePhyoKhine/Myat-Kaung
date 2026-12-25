import { Prisma } from "@prisma/client";
import { RequestError } from "./http.js";

/** Half-up to the existing money precision, Decimal(18,2). */
export function roundedMoney(value: Prisma.Decimal): Prisma.Decimal {
  return new Prisma.Decimal(value.toDecimalPlaces(2).toString());
}

/** Half-up to the existing quantity precision, Decimal(18,6). Same rule as FIFO `qtyOf`. */
export function roundedBaseQuantity(quantity: Prisma.Decimal, quantityInBase: Prisma.Decimal): Prisma.Decimal {
  return new Prisma.Decimal(quantity.mul(quantityInBase).toDecimalPlaces(6).toString());
}

export function discountedMoney(gross: Prisma.Decimal, discountPercent: Prisma.Decimal): Prisma.Decimal {
  let discount = discountPercent;
  if (discount.lt(0)) discount = new Prisma.Decimal(0);
  if (discount.gt(100)) discount = new Prisma.Decimal(100);
  const factor = new Prisma.Decimal(1).sub(discount.div(100));
  return roundedMoney(gross.mul(factor));
}

export function assertPostableBaseQuantity(
  quantity: Prisma.Decimal,
  quantityInBase: Prisma.Decimal,
  label: string,
): Prisma.Decimal {
  const base = roundedBaseQuantity(quantity, quantityInBase);
  if (!base.gt(0)) {
    throw new RequestError(
      400,
      `${label}: ယူနစ်ပြောင်းပြီး အခြေခံအရေအတွက်သည် ဒသမ ၆ လုံးတွင် 0 ဖြစ်သွားသည်။ ဒီအရေအတွက်ကို မသိမ်းနိုင်ပါ`,
    );
  }
  return base;
}

export function assertPostableMoney(amount: Prisma.Decimal, label: string): Prisma.Decimal {
  const money = roundedMoney(amount);
  if (!money.gt(0)) {
    throw new RequestError(
      400,
      `${label}: ငွေပမာဏ 0.00 ဖြစ်သွားသည်။ ဈေး 0၊ လျှော့ဈေး 100% သို့မဟုတ် အလွန်သေးသော တန်ဖိုးကို မသိမ်းပါ`,
    );
  }
  return money;
}
