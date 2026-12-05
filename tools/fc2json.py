"""Reduce an S-100 feature catalogue to what the portrayal host needs."""
import json, sys
import xml.etree.ElementTree as ET

NS = {'fc': 'http://www.iho.int/S100FC/5.2', 'b': 'http://www.iho.int/S100Base/5.0'}

def bindings(el):
    out = {}
    for ab in el.findall('fc:attributeBinding', NS):
        code = ab.find('fc:attribute', NS).get('ref')
        upper = ab.find('fc:multiplicity/b:upper', NS)
        inf = upper is None or upper.get('infinite') == 'true' or not (upper.text or '').strip()
        out[code] = None if inf else int(upper.text)
    return out

def main(src, dst):
    root = ET.parse(src).getroot()
    fc = {'simple': {}, 'complex': {}, 'features': {}, 'information': {}, 'roles': [], 'informationAssociations': [], 'featureAssociations': []}
    for a in root.iterfind('fc:S100_FC_SimpleAttributes/fc:S100_FC_SimpleAttribute', NS):
        fc['simple'][a.findtext('fc:code', namespaces=NS)] = a.findtext('fc:valueType', namespaces=NS)
    for a in root.iterfind('fc:S100_FC_ComplexAttributes/fc:S100_FC_ComplexAttribute', NS):
        sub = {}
        for sb in a.findall('fc:subAttributeBinding', NS):
            code = sb.find('fc:attribute', NS).get('ref')
            upper = sb.find('fc:multiplicity/b:upper', NS)
            inf = upper is None or upper.get('infinite') == 'true' or not (upper.text or '').strip()
            sub[code] = None if inf else int(upper.text)
        fc['complex'][a.findtext('fc:code', namespaces=NS)] = sub
    for kind, path in (('features', 'fc:S100_FC_FeatureTypes/fc:S100_FC_FeatureType'), ('information', 'fc:S100_FC_InformationTypes/fc:S100_FC_InformationType')):
        for t in root.iterfind(path, NS):
            sup = t.find('fc:superType', NS)
            fc[kind][t.findtext('fc:code', namespaces=NS)] = {'bindings': bindings(t), 'super': sup.text.strip() if sup is not None and sup.text else None}
        for code, t in fc[kind].items():
            merged, cur = {}, t
            while cur:
                for k, v in cur['bindings'].items():
                    merged.setdefault(k, v)
                cur = fc[kind].get(cur['super']) if cur['super'] else None
            t['bindings'] = merged
    fc['roles'] = sorted(r.findtext('fc:code', namespaces=NS) for r in root.iterfind('fc:S100_FC_Roles/fc:S100_FC_Role', NS))
    fc['informationAssociations'] = [r.findtext('fc:code', namespaces=NS) for r in root.iterfind('fc:S100_FC_InformationAssociations/fc:S100_FC_InformationAssociation', NS)]
    fc['featureAssociations'] = [r.findtext('fc:code', namespaces=NS) for r in root.iterfind('fc:S100_FC_FeatureAssociations/fc:S100_FC_FeatureAssociation', NS)]
    json.dump(fc, open(dst, 'w'), separators=(',', ':'))
    print({k: len(v) for k, v in fc.items()})

main(sys.argv[1], sys.argv[2])
