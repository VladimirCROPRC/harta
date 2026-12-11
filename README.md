# Harta județelor

Hartă statică Leaflet. Fiecare județ are propriul grup de layere, iar **Radio Only** reunește punctele din foile PIL fără duplicate la aceeași poziție.

Cablurile fiecărui județ sunt împărțite după `Owner / Lessor` în **Mobil** (Vodafone), **FIX** (Vodafone Fixed), **ISS** (Vodafone_ISS) și **3th Party** (ceilalți proprietari). Linia este întreruptă dacă amplasarea sau tipul de instalare conține `Underground`. La selectarea cablului, harta evidențiază segmentele cu același nume și proprietar.

Căutarea după nume de site și coordonate rulează în browser. Căutarea după adresă folosește [Photon](https://github.com/komoot/photon) și pornește numai la trimiterea formularului.

Layerul **MapInfo** folosește geometriile liniare de cablu și fibră din harta Infra, cu grupul Optix exclus. Pentru a-l reconstrui, rulează `python import_mapinfo.py /cale/către/infra/dist`. Se încarcă pe zone, începând de la nivelul de zoom 10.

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

Foile cu puncte de inflexiune sunt folosite la reconstruirea traseelor de cablu.

Conversia necesită `shapely` (versiunea 2 sau mai nouă). Punctele din afara județului sunt excluse din grupul său, iar liniile sunt decupate la limită. Mai multe județe pot fi active simultan. Radio Only afișează punctele din județele active sau toate punctele când niciun județ nu este activ.

Limitele administrative provin din [geoBoundaries gbOpen ROU ADM1](https://www.geoboundaries.org/api/current/gbOpen/ROU/ADM1/), sursa World Bank (2017), licență [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Fișierul sursă](https://www.geoboundaries.org/data/snapshots/1c423398df24ddf6e730b116567d2181c9782778d0459c3f3b76ca2f9f12b6bc/gbOpen/ROU/ADM1/geoBoundaries-ROU-ADM1.geojson) este inclus comprimat în `boundaries/`.
