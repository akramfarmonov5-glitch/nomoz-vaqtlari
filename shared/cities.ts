export interface City {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

export const CITIES: City[] = [
  { id: 'Andijan', name: 'Andijon', lat: 40.782064, lng: 72.344236 },
  { id: 'Angren', name: 'Angren', lat: 41.0111, lng: 70.1436 },
  { id: 'Bekobod', name: 'Bekobod', lat: 40.2167, lng: 69.2667 },
  { id: 'Bukhara', name: 'Buxoro', lat: 39.774722, lng: 64.428611 },
  { id: 'Chirchiq', name: 'Chirchiq', lat: 41.4689, lng: 69.5822 },
  { id: 'Denov', name: 'Denov', lat: 38.2667, lng: 67.8989 },
  { id: 'Fergana', name: "Farg'ona", lat: 40.384211, lng: 71.784318 },
  { id: 'Gulistan', name: 'Guliston (Sirdaryo)', lat: 40.489722, lng: 68.784167 },
  { id: 'Jizzakh', name: 'Jizzax', lat: 40.115833, lng: 67.842222 },
  { id: 'Karshi', name: 'Qarshi (Qashqadaryo)', lat: 38.861111, lng: 65.795 },
  { id: 'Kokand', name: "Qo'qon", lat: 40.5286, lng: 70.9425 },
  { id: 'Margilan', name: "Marg'ilon", lat: 40.4715, lng: 71.7147 },
  { id: 'Namangan', name: 'Namangan', lat: 41.001111, lng: 71.667556 },
  { id: 'Navoiy', name: 'Navoiy', lat: 40.084444, lng: 65.379167 },
  { id: 'Nukus', name: "Nukus (Qoraqalpog'iston)", lat: 42.461895, lng: 59.616645 },
  { id: 'Olmaliq', name: 'Olmaliq', lat: 40.8433, lng: 69.5958 },
  { id: 'Samarkand', name: 'Samarqand', lat: 39.627012, lng: 66.974973 },
  { id: 'Shahrisabz', name: 'Shahrisabz', lat: 39.0533, lng: 66.8278 },
  { id: 'Tashkent', name: 'Toshkent', lat: 41.311081, lng: 69.240562 },
  { id: 'Termez', name: 'Termiz (Surxondaryo)', lat: 37.224167, lng: 67.278333 },
  { id: 'Urgench', name: 'Urganch (Xorazm)', lat: 41.55, lng: 60.633333 },
  { id: 'Khiva', name: 'Xiva', lat: 41.3783, lng: 60.3639 },
  { id: 'Zarafshon', name: 'Zarafshon', lat: 41.5753, lng: 64.1986 },
];

export const DEFAULT_CITY_ID = 'Tashkent';
export const DEFAULT_CITY = CITIES.find((city) => city.id === DEFAULT_CITY_ID) ?? CITIES[0];

export function findCityById(cityId?: string | null): City | undefined {
  if (!cityId) {
    return undefined;
  }
  return CITIES.find((city) => city.id === cityId);
}
