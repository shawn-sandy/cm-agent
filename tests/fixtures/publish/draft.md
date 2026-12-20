---
title: "Shipping a CMS connector: notes from the first build"
slug: shipping-a-cms-connector
excerpt: "What it takes to publish one Markdown draft to four different CMSes."
categories: [Engineering]
tags: [cms, publishing, agents]
featuredImage: ./images/connector-cover.png
featuredImageAlt: "Four labelled boxes connected to one Markdown file"
---

## Why one draft

Every CMS stores a post differently, but the writing starts in the same place:
a Markdown file with frontmatter. This draft is the shared test input for every
connector guide.

## What changes per CMS

- The **body format**: HTML, Markdown, blocks JSON or rich-text JSON
- How **categories and tags** are referenced: by name, ID or UUID
- How **media** is uploaded and linked
- What **draft** and **published** mean

Read the [publishing spec format](https://example.com/docs/spec-format) for the
field types every connector maps to.

![A diagram of one draft going to four CMSes](./images/connector-diagram.png)

## A small example

```js
const status = 'draft';
console.log(`Publishing as ${status}`);
```

The post stays a draft until someone confirms that it should go live.
