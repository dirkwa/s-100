"""Writes test/data/s104/sample.h5 and test/data/s111/sample.h5: made-up
S-104 2.0 (a 3 x 2 grid) and S-111 2.0 (three positions) datasets, two
times each.

python3 tools/time-series-fixtures.py (needs h5py and numpy)
"""

import h5py
import numpy as np

INFO = np.dtype([(n, h5py.string_dtype()) for n in (
    "code", "name", "uom.name", "fillValue", "datatype", "lower", "upper", "closure")])
TIMES = ("20260101T000000Z", "20260101T003000Z")


def root(f, product):
    f.attrs["productSpecification"] = product
    f.attrs["issueDate"] = "20260101"
    f.attrs["issueTime"] = "000000Z"
    f.attrs["horizontalCRS"] = np.int32(4326)
    f.attrs["westBoundLongitude"] = np.float32(10.0)
    f.attrs["eastBoundLongitude"] = np.float32(10.002)
    f.attrs["southBoundLatitude"] = np.float32(50.0)
    f.attrs["northBoundLatitude"] = np.float32(50.001)


def times(instance, values):
    instance.attrs["numberOfTimes"] = np.uint32(len(TIMES))
    instance.attrs["numGRP"] = np.uint32(len(TIMES))
    for i, (time, data) in enumerate(zip(TIMES, values), start=1):
        group = instance.create_group(f"Group_{i:03d}")
        group.attrs["timePoint"] = time
        group.create_dataset("values", data=data)


with h5py.File("test/data/s104/sample.h5", "w") as f:
    root(f, "INT.IHO.S-104.2.0")
    f.attrs["verticalDatum"] = np.int8(12)
    f.create_group("Group_F").create_dataset("WaterLevel", data=np.array([
        ("waterLevelHeight", "Water Level Height", "metre", "-9999.00", "H5T_FLOAT", "-99.99", "99.99", "closedInterval"),
        ("waterLevelTrend", "Water Level Trend", "", "0", "H5T_ENUM", "", "", ""),
    ], dtype=INFO))
    container = f.create_group("WaterLevel")
    container.attrs["dataCodingFormat"] = np.uint8(2)
    container.attrs["numInstances"] = np.uint8(1)
    instance = container.create_group("WaterLevel.01")
    instance.attrs["gridOriginLongitude"] = 10.0
    instance.attrs["gridOriginLatitude"] = 50.0
    instance.attrs["gridSpacingLongitudinal"] = 0.001
    instance.attrs["gridSpacingLatitudinal"] = 0.001
    instance.attrs["numPointsLongitudinal"] = np.uint32(3)
    instance.attrs["numPointsLatitudinal"] = np.uint32(2)
    trend = h5py.enum_dtype({"decreasing": 1, "increasing": 2, "steady": 3}, basetype="u1")
    node = np.dtype([("waterLevelHeight", "<f4"), ("waterLevelTrend", trend), ("uncertainty", "<f4")])
    grids = []
    for step, t in ((0.0, 2), (0.5, 1)):
        values = np.zeros((2, 3), node)
        values["waterLevelHeight"] = np.array([[1.0, 1.1, 1.2], [1.3, -9999.0, 1.5]]) + step
        values["waterLevelHeight"][1, 1] = -9999.0
        values["waterLevelTrend"] = t
        values["uncertainty"] = -1.0
        grids.append(values)
    times(instance, grids)

with h5py.File("test/data/s111/sample.h5", "w") as f:
    root(f, "INT.IHO.S-111.2.0")
    f.create_group("Group_F").create_dataset("SurfaceCurrent", data=np.array([
        ("surfaceCurrentSpeed", "Surface Current Speed", "knot", "-1.0", "H5T_FLOAT", "0.00", "", "geSemiInterval"),
        ("surfaceCurrentDirection", "Surface Current Direction", "degree", "-1.0", "H5T_FLOAT", "0.0", "359.9", "closedInterval"),
    ], dtype=INFO))
    container = f.create_group("SurfaceCurrent")
    container.attrs["dataCodingFormat"] = np.uint8(3)
    container.attrs["numInstances"] = np.uint8(1)
    instance = container.create_group("SurfaceCurrent.01")
    instance.attrs["numberOfNodes"] = np.uint32(3)
    position = np.dtype([("longitude", "<f8"), ("latitude", "<f8")])
    instance.create_group("Positioning").create_dataset("geometryValues", data=np.array(
        [(10.0, 50.0), (10.001, 50.0005), (10.002, 50.001)], dtype=position))
    node = np.dtype([("surfaceCurrentSpeed", "<f4"), ("surfaceCurrentDirection", "<f4")])
    times(instance, [
        np.array([(0.5, 90.0), (1.0, 180.0), (-1.0, -1.0)], dtype=node),
        np.array([(0.75, 95.0), (1.25, 185.0), (2.0, 270.0)], dtype=node),
    ])
