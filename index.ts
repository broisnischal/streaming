import express from "express";
import { statSync, createReadStream } from "fs";
import fs from "node:fs";
import path from "path";
import crypto from "node:crypto";
import multer from "multer";

const app = express();

const uploadsDir = path.join(__dirname, "uploads");
const tempDir = path.join(__dirname, "temp");

// Ensure directories exist
[uploadsDir, tempDir].forEach((dir) => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
});

// multer upload
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, tempDir);
  },
  filename: function (req, file, cb) {
    cb(null, Date.now() + "-" + file.originalname);
  },
});

const upload = multer({ storage });

const uploads = new Map();

app.post("/upload/init", express.json(), (req, res) => {
  const { fileName, fileSize, fileType } = req.body;
  const uploadId = crypto.randomBytes(16).toString("hex");

  uploads.set(uploadId, {
    fileName,
    fileSize,
    fileType,
    chunks: new Set(),
    path: path.join(uploadsDir, uploadId),
  });

  res.json({ uploadId });
});

app.put("/upload/chunk/:uploadId", upload.single("chunk"), (req, res) => {
  const uploadId = req.params.uploadId;

  const chunkNumber = parseInt(req.headers["x-chunk-number"] as string);

  const upload = uploads.get(uploadId);

  if (!upload) {
    res.status(404).send("Upload not found");
    return;
  }

  if (upload.chunks.has(chunkNumber)) {
    res.status(409).send("Chunk already uploaded");
    return;
  }

  const chunkPath = path.join(upload.path, `chunk.${chunkNumber}`);

  console.log(req.file);

  fs.renameSync(req.file!.path, chunkPath);

  upload.chunks.add(chunkNumber);

  // if (upload.chunks.size === upload.fileSize) {
  //   const videoPath = path.join(uploadsDir, upload.fileName);

  //   fs.createReadStream(path.join(upload.path, "chunk.0"))
  //     .pipe(fs.createWriteStream(videoPath))
  //     .on("finish", () => {
  //       uploads.delete(uploadId);
  //       res.send("Upload complete");
  //     });
  // } else {
  //   res.send("Chunk uploaded");
  // }

  return res.json({
    received: true,
    completedChunks: Array.from(upload.chunks),
  });
});

app.post("/upload/complete/:id", async (req, res) => {
  const { id } = req.params;

  const upload = uploads.get(id);
  if (!upload) {
    res.status(404).send("Upload not found");
  }

  const finalPath = path.join(uploadsDir, upload.fileName);
  const writeStream = fs.createWriteStream(finalPath);

  const sortedChunks = Array.from(upload.chunks).sort(
    (a: any, b: any) => a - b
  );

  for (const chunkNumber of sortedChunks) {
    const chunkPath = path.join(upload.path, `chunk.${chunkNumber}`);
    // await fs.promises.access(chunkPath);

    await new Promise((res, rej) => {
      const readStream = fs.createReadStream(chunkPath);
      readStream.pipe(writeStream);
      readStream.on("end", res);
      readStream.on("error", rej);
    });

    fs.unlinkSync(chunkPath);
  }

  writeStream.end();

  // clean up
  fs.rmdirSync(upload.path);
  uploads.delete(id);

  return res.json({
    upload: "completed",
  });
});

app.get("/upload/status/:id", (req, res) => {
  const { id } = req.params;

  const upload = uploads.get(id);

  if (!upload) {
    res.status(404).send("Upload not found");
  }

  return res.json({
    fileName: upload.fileName,
    fileSize: upload.fileSize,
    completedChunks: Array.from(upload.chunks),
  });
});

app.get("/video", (req, res) => {
  const videoPath = path.join(__dirname, "video.mp4");
  const stat = statSync(videoPath);
  const fileSize = stat.size;
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const chunksize = end - start + 1;
    const stream = createReadStream(videoPath, { start, end });

    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Accept-Ranges": "bytes",
      "Content-Length": chunksize,
      "Content-Type": "video/mp4",
    });

    stream.pipe(res);
  } else {
    res.writeHead(200, {
      "Content-Length": fileSize,
      "Content-Type": "video/mp4",
    });
    createReadStream(videoPath).pipe(res);
  }
});

// @ts-ignore
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).send("Internal Server Error");
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
