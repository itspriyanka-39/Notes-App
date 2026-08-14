const express=require('express');
const mongoose=require('mongoose');
const axios = require("axios");
const rateLimit = require("express-rate-limit");
const cookieParser = require("cookie-parser");
const { Queue, Worker } = require("bullmq");
const Redis = require("ioredis");
const redis = new Redis({
    host: "127.0.0.1",
    port: 6379
});
const noteQueue = new Queue("noteQueue", {
    connection: {
        host: "127.0.0.1",
        port: 6379
    }
});
const temporaryNotes = [];
const app=express();

const path=require('path');
const bcrypt = require("bcryptjs");
const User = require("./models/User");
const Note=require("./Models/Note");
const authMiddleware = require("./middleware/auth");
const dotenv = require("dotenv");
const jwt = require("jsonwebtoken");
const quoteLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    limit: 5,             // maximum 5 requests
    message: {
        message: "Too many requests. Please try again later."
    }
});

dotenv.config();

mongoose.connect('mongodb://localhost:27017/notes') 
.then(()=>console.log('connected to mongodb'))
.catch((err)=>console.log('"Momgodb Error: ', err));
 
app.set('view engine','ejs');
app.use(function(req, res, next) {
    console.log(`${req.method} ${req.url}`);
    next();
});
app.use(express.json());
app.use(express.urlencoded({extended:true}));
app.use(cookieParser());
app.use(express.static(path.join(__dirname,'public')));
app.get('/about', authMiddleware, function(req, res) {
    res.render('about');
});

app.get('/', authMiddleware, async function(req, res) {

    try {

        const notes = await Note.find({
            user: req.user.userId
        });

        res.render('index', {
            notes: notes
        });

    } catch (err) {

        console.log(err);
        res.status(500).send('Error Fetching notes');
    }
});
app.post('/create', authMiddleware, async function(req, res) {

    console.log("CREATE BODY:", req.body);

    const { title, notes } = req.body;

    // Server-side validation
    if (!title || !notes) {
        return res.status(400).send("Title and notes are required");
    }

    if (title.trim().length < 3) {
        return res.status(400).send("Title must be at least 3 characters");
    }

    if (notes.trim().length < 5) {
        return res.status(400).send("Notes must be at least 5 characters");
    }

    try {

        // Temporary server-side storage
        temporaryNotes.push({
            title: title.trim(),
            notes: notes.trim(),
            user: req.user.userId,
            createdAt: new Date()
        });

        console.log("TEMPORARY STORAGE:", temporaryNotes);

        // Permanent MongoDB storage
        const note = await Note.create({
            title: title.trim(),
            notes: notes.trim(),
            user: req.user.userId
        });

        console.log("CREATED:", note);

        await redis.del("notes");

        await noteQueue.add("noteCreated", {
            title: title.trim()
        });

        res.redirect('/');

    } catch (err) {

        console.log("CREATE ERROR:", err);

        res.status(500).send("Error creating note");
    }
});
app.get('/temporary-notes', authMiddleware, function(req, res) {
    res.json(temporaryNotes);
});
app.get('/notes', authMiddleware, async function(req, res) {

    try {

        // 1. Check Redis cache
        const cachedNotes = await redis.get("notes");

        if (cachedNotes) {
            console.log("Data coming from Redis cache");
            return res.json(JSON.parse(cachedNotes));
        }

        // 2. Cache nahi mila → MongoDB se data lao
        console.log("Data coming from MongoDB");

        const notes = await Note.find();

        // 3. MongoDB data Redis mein save karo
        await redis.set(
            "notes",
            JSON.stringify(notes),
            "EX",
            60
        );

        // 4. Response
        res.json(notes);

    } catch (err) {

        console.log(err);

        res.status(500).json({
            message: "Error fetching notes"
        });
    }
});
app.get('/quote',quoteLimiter, async function(req, res) {

    try {
        const response = await axios.get(
            'https://dummyjson.com/quotes/random'
        );

        res.json(response.data);

    } catch (err) {
        console.log(err.message);
        if (err.response) {
        return res.status(err.response.status).json({
            message: "External API error"
        });
    }

        res.status(500).json({
            message: "Internal server error"
        });
    }

});

app.post("/register", async function(req, res) {

    const { username, password } = req.body;

    try {

        const hashedPassword = await bcrypt.hash(password, 10);

        const user = await User.create({
            username: username,
            password: hashedPassword
        });
        res.redirect('/login');

    } catch (err) {
        console.log(err.message);

        res.status(500).json({
            message: "Error registering user"
        });
    }
});
app.post("/login", async function(req, res) {

    const { username, password } = req.body;

    try {

        // 1. User ko database mein find karo
        const user = await User.findOne({ username: username });

        if (!user) {
            return res.status(401).json({
                message: "Invalid username or password"
            });
        }

        // 2. Password compare karo
        const isMatch = await bcrypt.compare(password, user.password);

        if (!isMatch) {
            return res.status(401).json({
                message: "Invalid username or password"
            });
        }

        // 3. JWT token generate karo
        const token = jwt.sign(
            { userId: user._id },
            process.env.JWT_SECRET,
            { expiresIn: "1d" }
        );

        // 4. Token response mein bhejo
        res.cookie("token", token, {
    httpOnly: true,
    maxAge: 24 * 60 * 60 * 1000
});
res.redirect('/');


    } catch (err) {

        console.log(err);

        res.status(500).json({
            message: "Login error"
        });
    }
});
app.get('/login', function(req, res) {
    res.render('login');
});
app.get('/register', function(req, res) {
    res.render('register');
});
app.get('/edit/:id', authMiddleware, async function(req, res) {

    try {

        const note = await Note.findById(req.params.id);

        if (!note) {
            return res.status(404).send("Note not found");
        }

        res.render('edit', { note: note });

    } catch (err) {

        console.log("EDIT ERROR:", err);

        res.status(500).send("Error loading note");
    }

});
app.post('/edit/:id', authMiddleware, async function(req, res) {

    try {

        const updatedNote = await Note.findByIdAndUpdate(
            req.params.id,
            {
                title: req.body.title,
                notes: req.body.notes
            },
            { new: true }
        );

        if (!updatedNote) {
            return res.status(404).send("Note not found");
        }

        // Old Redis cache remove
        await redis.del("notes");

        res.redirect('/');

    } catch (err) {

        console.log("UPDATE ERROR:", err);

        res.status(500).send("Error updating note");
    }

});
app.post('/delete/:id', authMiddleware, async function(req, res) {

    try {

        console.log("DELETE ID:", req.params.id);

        const deletedNote = await Note.findOneAndDelete({
            _id: req.params.id,
            user: req.user.userId
        });

        if (!deletedNote) {
            return res.status(404).send("Note not found or unauthorized");
        }

        await redis.del("notes");

        console.log("DELETED NOTE:", deletedNote);

        res.redirect('/');

    } catch (err) {

        console.log("DELETE ERROR:", err);

        res.status(500).send("Error deleting note");
    }
});

app.listen(3000);