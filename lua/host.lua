-- S-100 Part 9a host functions over the DS (dataset) and FC (feature catalogue) tables.

local UNKNOWN = '13BD40516CF742E886D5B4125DBB89742A043D0050E44B568CBB1FDDA8B464FF'
local KIND_NAME = { 'Point', 'MultiPoint', 'Curve', 'CompositeCurve', 'Surface' }

OUT = {}
ERRORS = {}

local function keys(t)
  local r = {}
  for k in pairs(t) do r[#r + 1] = k end
  table.sort(r)
  return r
end

local function container(attrs, path)
  if path == nil or path == '' then return attrs end
  local cur = attrs
  for code, idx in string.gmatch(path, '([^:;]+):(%d+)') do
    idx = tonumber(idx)
    local n, found = 0, nil
    for _, a in ipairs(cur) do
      if a.c == code then
        n = n + 1
        if n == idx then found = a break end
      end
    end
    if not found then return {} end
    cur = found.k or {}
  end
  return cur
end

local function simpleValues(attrs, path, code)
  local r = {}
  for _, a in ipairs(container(attrs, path)) do
    if a.c == code and not a.k then
      r[#r + 1] = (a.v == '' and UNKNOWN) or a.v
    end
  end
  return r
end

local function complexCount(attrs, path, code)
  local n = 0
  for _, a in ipairs(container(attrs, path)) do
    if a.c == code then n = n + 1 end
  end
  return n
end

local function assocIds(list, assoc, role)
  local r = {}
  for _, x in ipairs(list or {}) do
    if (x.a == assoc or (x.a == nil and role ~= nil)) and (role == nil or x.r == role) then r[#r + 1] = x.i end
  end
  return r
end

local function kindOf(sid) return string.match(sid, '^([^|]+)') end

local function orientation(o)
  if o == 1 then return 'Forward' elseif o == 2 then return 'Reverse' end
  return nil
end

local function spatialAssociation(ref)
  return CreateSpatialAssociation(kindOf(ref.s), ref.s, orientation(ref.o), ref.mn, ref.mx)
end

local function point(x, y, z)
  return CreatePoint(tostring(x), tostring(y), z and tostring(z) or nil)
end

function HostGetFeatureIDs() return DS.FI end
function HostFeatureGetCode(id) return DS.F[id].c end
function HostGetInformationTypeIDs() return keys(DS.I) end
function HostInformationTypeGetCode(id) return DS.I[id].c end

function HostFeatureGetSimpleAttribute(id, path, code) return simpleValues(DS.F[id].a, path, code) end
function HostFeatureGetComplexAttributeCount(id, path, code) return complexCount(DS.F[id].a, path, code) end
function HostInformationTypeGetSimpleAttribute(id, path, code) return simpleValues(DS.I[id].a, path, code) end
function HostInformationTypeGetComplexAttributeCount(id, path, code) return complexCount(DS.I[id].a, path, code) end

function HostFeatureGetSpatialAssociations(id)
  local r = {}
  for _, ref in ipairs(DS.F[id].sp) do r[#r + 1] = spatialAssociation(ref) end
  return r
end

function HostFeatureGetAssociatedFeatureIDs(id, assoc, role) return assocIds(DS.F[id].fa, assoc, role) end
function HostFeatureGetAssociatedInformationIDs(id, assoc, role) return assocIds(DS.F[id].ia, assoc, role) end

function HostGetSpatialIDs() return keys(DS.SP) end

function HostGetSpatial(sid)
  local s = DS.SP[sid]
  if not s then return nil end
  if s.k == 1 then
    return point(s.x, s.y, s.z)
  elseif s.k == 2 then
    local pts = {}
    local p = s.p
    for i = 1, #p, 3 do
      local z = p[i + 2]
      pts[#pts + 1] = point(p[i], p[i + 1], (z == z) and z or nil)
    end
    return CreateMultiPoint(pts)
  elseif s.k == 3 then
    local cps = {}
    local xy = s.xy or {}
    for i = 1, #xy, 2 do cps[#cps + 1] = point(xy[i], xy[i + 1]) end
    local b = s.b and CreateSpatialAssociation('Point', 'Point|' .. s.b) or nil
    local e = s.e and CreateSpatialAssociation('Point', 'Point|' .. s.e) or nil
    return CreateCurve(b, e, { CreateCurveSegment(cps, 'Loxodromic') })
  elseif s.k == 4 then
    local r = {}
    for _, ref in ipairs(s.r) do r[#r + 1] = spatialAssociation(ref) end
    return CreateCompositeCurve(r)
  elseif s.k == 5 then
    local outer, inner = nil, {}
    for _, ref in ipairs(s.r) do
      if ref.u == 1 then outer = spatialAssociation(ref) else inner[#inner + 1] = spatialAssociation(ref) end
    end
    return CreateSurface(outer, inner)
  end
end

function HostSpatialGetAssociatedInformationIDs(sid, assoc, role)
  local s = DS.SP[sid]
  return assocIds(s and s.ia, assoc, role)
end

function HostSpatialGetAssociatedFeatureIDs(sid) return DS.SF[sid] or {} end

function HostGetFeatureTypeCodes() return keys(FC.F) end
function HostGetInformationTypeCodes() return keys(FC.I) end
function HostGetSimpleAttributeTypeCodes() return keys(FC.S) end
function HostGetComplexAttributeTypeCodes() return keys(FC.C) end
function HostGetRoleTypeCodes() return FC.R end
function HostGetInformationAssociationTypeCodes() return FC.IA end
function HostGetFeatureAssociationTypeCodes() return FC.FA end

local function bindings(b)
  local r = {}
  for code, upper in pairs(b or {}) do
    r[code] = { Type = 'AttributeBinding', AttributeCode = code, LowerMultiplicity = 0, UpperMultiplicity = upper or nil, Sequential = false, PermittedValues = {} }
  end
  return r
end

function HostGetFeatureTypeInfo(code)
  if not FC.F[code] then return nil end
  return { Type = 'FeatureType', Code = code, AttributeBindings = bindings(FC.F[code]) }
end

function HostGetInformationTypeInfo(code)
  return { Type = 'InformationType', Code = code, AttributeBindings = bindings(FC.I[code]) }
end

function HostGetSimpleAttributeTypeInfo(code)
  return { Type = 'SimpleAttribute', Code = code, ValueType = FC.S[code] }
end

function HostGetComplexAttributeTypeInfo(code)
  return { Type = 'ComplexAttribute', Code = code, AttributeBindings = bindings(FC.C[code]) }
end

function HostSpatialRelate() error('HostSpatialRelate is not supported') end

function HostDebuggerEntry(action, message)
  if action == 'trace' and type(message) == 'string' and string.sub(message, 1, 5) == 'Error' then
    ERRORS[#ERRORS + 1] = message
  elseif action == 'first_chance_error' then
    ERRORS[#ERRORS + 1] = tostring(message)
  end
end

function HostPortrayalEmit(featureReference, drawingInstructions, observed)
  OUT[#OUT + 1] = featureReference .. '\t' .. drawingInstructions
  return true
end
