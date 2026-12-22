import type { BodyType } from "../scene/carWireframe";

export interface VehicleColorOption {
  label: string;
  hex: string;
}

export const VEHICLE_COLORS: VehicleColorOption[] = [
  { label: "Beyaz", hex: "#d8e0ea" },
  { label: "Gümüş", hex: "#9aa6b5" },
  { label: "Antrasit", hex: "#4b5563" },
  { label: "Siyah", hex: "#1c2430" },
  { label: "Lacivert", hex: "#26466d" },
  { label: "Kırmızı", hex: "#9e2a2b" },
  { label: "Zümrüt", hex: "#1f5143" },
  { label: "Bakır", hex: "#9a502c" },
];

/** Faz 1 demo aracı — gerçek üründe araç dosyasından gelir. */
export const demoVehicle = {
  plate: "34 ABC 123",
  customerId: "MST-001",
  model: "Renault Megane",
  year: 2019,
  vin: "VF1···847",
  bodyType: "sedan" as BodyType,
  color: "#26466d",
  km: 84_500,
  owner: "A. Yılmaz",
  phone: "0532 ··· ·· 41",
};
