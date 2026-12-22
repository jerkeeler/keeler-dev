import piexif
from PIL import Image

AUTHOR = "Jeremy Keeler"
LICENSE_URL = "https://creativecommons.org/licenses/by-nc/4.0/"
LICENSOR_URL = "https://keeler.dev/photos/license"
COPYRIGHT = f"Copyright {AUTHOR}. Licensed under CC BY-NC 4.0: {LICENSE_URL}"

EXIF = {piexif.ImageIFD.Artist: AUTHOR, piexif.ImageIFD.Copyright: COPYRIGHT}
# Google reads the IPTC fields, and IPTC stores the license links only in XMP.
XMP = f"""<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about=""
 xmlns:dc="http://purl.org/dc/elements/1.1/"
 xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"
 xmlns:plus="http://ns.useplus.org/ldf/xmp/1.0/"
 xmlns:xmpRights="http://ns.adobe.com/xap/1.0/rights/"
 photoshop:Credit="{AUTHOR}"
 xmpRights:WebStatement="{LICENSE_URL}">
<dc:creator><rdf:Seq><rdf:li>{AUTHOR}</rdf:li></rdf:Seq></dc:creator>
<dc:rights><rdf:Alt><rdf:li xml:lang="x-default">{COPYRIGHT}</rdf:li></rdf:Alt></dc:rights>
<plus:Licensor><rdf:Seq><rdf:li rdf:parseType="Resource">
<plus:LicensorURL>{LICENSOR_URL}</plus:LicensorURL>
</rdf:li></rdf:Seq></plus:Licensor>
</rdf:Description>
</rdf:RDF>
</x:xmpmeta>
<?xpacket end="r"?>""".encode()


def save_carrier(path):
    """Save a tiny image that ImageMagick can copy the credit from."""
    exif = piexif.dump({"0th": EXIF})
    Image.new("RGB", (1, 1)).save(path, exif=exif, xmp=XMP)


def credit_jpeg(path, orientation):
    """Add the credit without re-encoding the photo."""
    tags = EXIF | ({274: orientation} if orientation in range(2, 9) else {})
    piexif.insert(piexif.dump({"0th": tags}), str(path))
    body = b"http://ns.adobe.com/xap/1.0/\0" + XMP
    segment = b"\xff\xe1" + (len(body) + 2).to_bytes(2, "big") + body
    # Follow the EXIF segment, which piexif writes right after the 2-byte JPEG header.
    data = path.read_bytes()
    position = 4 + int.from_bytes(data[4:6], "big")
    path.write_bytes(data[:position] + segment + data[position:])
