"""Writes test/data/s102/sample.h5: a made-up S-102 3.0 dataset, 4 x 3 nodes,
other-fill.h5, the same with fill values other than the default, and
depth-only.h5, the same without the optional uncertainty (as GDAL writes a
single band).

python3 tools/s102-fixture.py (needs h5py and numpy)
"""

import h5py
import numpy as np

DEFAULT_FILL = 1000000.0


def strings(values):
    return np.array(values, dtype=h5py.string_dtype())


def write(path, depth_fill, uncertainty_fill, uncertainty=True):
    with h5py.File(path, "w") as f:
        f.attrs["productSpecification"] = "INT.IHO.S-102.3.0.0"
        f.attrs["issueDate"] = "20260101"
        f.attrs["horizontalCRS"] = np.int32(4326)
        f.attrs["verticalDatum"] = np.int8(12)
        f.attrs["westBoundLongitude"] = np.float32(10.0)
        f.attrs["eastBoundLongitude"] = np.float32(10.003)
        f.attrs["southBoundLatitude"] = np.float32(50.0)
        f.attrs["northBoundLatitude"] = np.float32(50.002)

        group_f = f.create_group("Group_F")
        info = np.dtype([(n, h5py.string_dtype()) for n in (
            "code", "name", "uom.name", "fillValue", "datatype", "lower", "upper", "closure")])
        rows = [("depth", "Depth", "metres", str(int(depth_fill)), "H5T_FLOAT", "-12000", "12000", "closedInterval")]
        if uncertainty:
            rows.append(("uncertainty", "Uncertainty", "metres", str(int(uncertainty_fill)), "H5T_FLOAT", "0", "12000", "geSemiInterval"))
        group_f.create_dataset("BathymetryCoverage", data=np.array(rows, dtype=info))

        coverage = f.create_group("BathymetryCoverage")
        coverage.attrs["numInstances"] = np.uint8(1)
        instance = coverage.create_group("BathymetryCoverage.01")
        instance.attrs["gridOriginLongitude"] = 10.0
        instance.attrs["gridOriginLatitude"] = 50.0
        instance.attrs["gridSpacingLongitudinal"] = 0.001
        instance.attrs["gridSpacingLatitudinal"] = 0.001
        instance.attrs["numPointsLongitudinal"] = np.uint32(4)
        instance.attrs["numPointsLatitudinal"] = np.uint32(3)
        instance.attrs["westBoundLongitude"] = np.float32(10.0)
        instance.attrs["eastBoundLongitude"] = np.float32(10.003)
        instance.attrs["southBoundLatitude"] = np.float32(50.0)
        instance.attrs["northBoundLatitude"] = np.float32(50.002)
        instance.attrs["numGRP"] = np.uint8(1)

        # Rows run north from the origin, columns east; one node has no data.
        depth = np.array([[1.5, 2.0, 2.5, 3.0], [4.0, depth_fill, 5.0, 5.5], [6.0, 7.0, 8.0, 9.0]], "<f4")
        members = [("depth", "<f4")] + ([("uncertainty", "<f4")] if uncertainty else [])
        values = np.zeros((3, 4), np.dtype(members))
        values["depth"] = depth
        if uncertainty:
            values["uncertainty"] = np.where(depth == depth_fill, uncertainty_fill, 0.5)
        instance.create_group("Group_001").create_dataset("values", data=values)


write("test/data/s102/sample.h5", DEFAULT_FILL, DEFAULT_FILL)
write("test/data/s102/other-fill.h5", -9999.0, 99.0)
write("test/data/s102/depth-only.h5", DEFAULT_FILL, DEFAULT_FILL, uncertainty=False)
