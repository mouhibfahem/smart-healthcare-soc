import os
import zipfile

zip_filename = "Projet_SOC_SmartHealthcare.zip"

include_dirs = [
    "api-gateway",
    "shared",
    "services",
    "contracts",
    "client-web",
    "tests"
]

include_files = [
    "docker-compose.yml",
    "Dockerfile",
    ".dockerignore",
    "package-lock.json",
    "package.json",
    "ecosystem.config.js",
    "nginx.conf",
    ".env.example",
    "DEPLOYMENT.md",
    "start_all.js",
    "start.bat",
    "presentation.html",
    "README.md",
    "RAPPORT_TECHNIQUE.md",
    "Chapitre 1_SOC.pdf",
    "Chapitre 2_SOA.pdf",
    "Chapitre 3_ Communications distribuées et XML pour l’intégration des services.pdf",
    "Chapitre 4.pdf",
    "Chapitre 5_REST.pdf",
    "Chapitre 6 Graph QL.pdf",
    "Chapitre 7_GrPC.pdf",
    "Projet 3éme année ING GINF.pdf"
]

exclude_extensions = [".log", ".tmp"]

print(f"Creating submission archive: {zip_filename}...")
count = 0

with zipfile.ZipFile(zip_filename, "w", zipfile.ZIP_DEFLATED) as zipf:
    # Add root files
    for f in include_files:
        if os.path.exists(f):
            zipf.write(f, arcname=f)
            count += 1
            print(f"  + Added file: {f}")

    # Add directories
    for d in include_dirs:
        if os.path.exists(d):
            for root, dirs, files in os.walk(d):
                # Ignore node_modules if present in subdirs
                if "node_modules" in root or ".git" in root:
                    continue
                for file in files:
                    if any(file.endswith(ext) for ext in exclude_extensions):
                        continue
                    filepath = os.path.join(root, file)
                    arcname = os.path.relpath(filepath, ".")
                    zipf.write(filepath, arcname=arcname)
                    count += 1
                    print(f"  + Added: {arcname}")

zip_size_mb = os.path.getsize(zip_filename) / (1024 * 1024)
print(f"\nSUCCESS: Archive '{zip_filename}' created successfully!")
print(f"Total files: {count} | Archive size: {zip_size_mb:.2f} MB")
