# Harta județelor

Hartă statică Leaflet. Fiecare județ are propriul grup de layere, iar **Radio Only** reunește punctele din foile PIL fără duplicate la aceeași poziție.

Cablurile fiecărui județ sunt împărțite după `Owner / Lessor` în **Mobil** (Vodafone), **FIX** (Vodafone Fixed), **ISS** (Vodafone_ISS) și **3th Party** (ceilalți proprietari). Linia întreruptă indică o amplasare subterană sau mixtă. Când amplasarea lipsește, harta folosește tipul de instalare.

## Rulare locală

```sh
python -m http.server 8000 --directory dist
```

Deschide [localhost:8000](http://localhost:8000).

## Reconstrucția datelor

```sh
python build_map.py Excel.zip --output dist
```

Arhiva trebuie să conțină câte un registru `.xlsx` pentru fiecare județ. Importul reconstruiește geometria cablurilor din `Segment path` și a rețelei subterane din identificatorii de la capete. Foile Radio, Router și Errors sunt omise. În setul curent, fișierul suplimentar Adjud este inclus ca layer separat în grupul Vrancea.
