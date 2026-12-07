import csv
import io
import json
import math
import re
import sys
import zipfile

day = sys.argv[1]
name = "thm" + day.replace("-", "") + "1.csv"
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read(1_000_001))) as archive:
    file = archive.getinfo(name)
    if file.file_size > 2_000_000:
        raise ValueError("File size")
    lines = archive.read(file).decode("cp1254").splitlines()

reader = csv.reader(lines, delimiter=";")
header = next(reader)
if [header[i] for i in (0, 4, 5, 6)] != ["TARIH", "ALT LIMIT FIYATI", "UST LIMIT FIYATI", "REFERANS FIYATI"]:
    raise ValueError("Unexpected BIST format")

rows = {}
for row in reader:
    if len(row) < 7 or row[0] != day or not re.fullmatch(r"[A-Z][A-Z0-9]{0,11}\.E", row[1]):
        continue
    try:
        lower, upper, reference = map(float, row[4:7])
    except ValueError:
        continue
    if all(map(math.isfinite, (lower, upper, reference))) and 0 < lower < upper and lower <= reference <= upper:
        symbol = row[1][:-2]
        if symbol in rows:
            raise ValueError("Duplicate price limit")
        rows[symbol] = {"lower": lower, "upper": upper, "reference": reference}
print(json.dumps(rows))
