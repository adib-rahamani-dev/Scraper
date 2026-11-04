import {useMemo,useState} from 'react';
import {MapPin,Search} from 'lucide-react';
import {iranCities,locationLabel,normalizePlace,provinces,resolveIranLocation} from '../shared/iran-geography';
import './location-filters.css';

export default function LocationFilters({city,onCityChange,district,onDistrictChange,allowDistrict,disabled}:{city:string;onCityChange:(value:string)=>void;district:string;onDistrictChange:(value:string)=>void;allowDistrict:boolean;disabled:boolean}) {
  const [province,setProvince]=useState('');
  const [query,setQuery]=useState('');
  const selected=resolveIranLocation(city);
  const options=useMemo(()=>iranCities.filter(item=>(!province||item.provinceId===province)&&(!query||normalizePlace(`${item.name} ${item.province}`).includes(normalizePlace(query)))),[province,query]);
  return <fieldset className="location-filters" disabled={disabled}>
    <legend className="sr-only">محدودهٔ جست‌وجو</legend>
    <label data-title="استان"><MapPin size={16}/><span className="sr-only">استان برای یافتن شهر</span><select aria-label="استان برای یافتن شهر" value={province} onChange={event=>{setProvince(event.target.value);setQuery('');onCityChange('iran');onDistrictChange('');}}><option value="">همهٔ استان‌ها</option>{provinces.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    <label className="location-find" data-title="یافتن شهر"><Search size={16}/><input aria-label="جست‌وجوی نام شهر" placeholder="نام شهر…" value={query} onChange={event=>setQuery(event.target.value)}/></label>
    <label data-title="شهر"><span className="sr-only">شهر</span><select aria-label="شهر" value={city} onChange={event=>{onCityChange(event.target.value);onDistrictChange('');}}><option value="iran">کل ایران</option>{!options.some(item=>`city:${item.id}`===city)&&city!=='iran'&&<option value={city}>{selected.label}</option>}{options.map(item=><option key={item.id} value={`city:${item.id}`}>{locationLabel(item)}{!province?` · ${item.province}`:''}</option>)}</select></label>
    {allowDistrict&&<label className="location-district" data-title="محلهٔ دیوار"><MapPin size={16}/><input aria-label="محلهٔ دیوار" value={district} disabled={disabled||city==='iran'} maxLength={80} onChange={event=>onDistrictChange(event.target.value)} placeholder={city==='iran'?'اول شهر را انتخاب کن':'اختیاری؛ مثلاً پونک'}/></label>}
    <small>{province&&city==='iran'?'استان فقط فهرست شهرها را محدود می‌کند؛ برای محدود شدن نتایج یک شهر انتخاب کن.':options.length===0?'شهری با این نام در فهرست نیست؛ از لینک فیلترشدهٔ سایت استفاده کن.':allowDistrict&&district?'محله پیش از شروع صف در انتخاب‌گر واقعی دیوار اعمال می‌شود؛ نبودن آن، اجرا را متوقف می‌کند.':`${iranCities.length.toLocaleString('fa-IR')} شهر · ۳۱ استان`}</small>
  </fieldset>;
}
