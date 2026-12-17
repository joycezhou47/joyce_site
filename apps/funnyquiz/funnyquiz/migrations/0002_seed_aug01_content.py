from datetime import date
from django.db import migrations


def seed_aug01_content(apps, schema_editor):
    Quiz = apps.get_model("funnyquiz", "Quiz")
    Question = apps.get_model("funnyquiz", "Question")
    Answer = apps.get_model("funnyquiz", "Answer")
    Quizstate = apps.get_model("funnyquiz", "Quizstate")

    if Quiz.objects.exists():
        return

    quiz = Quiz.objects.create(
        QuizName="你TM真的是多大的么！",
        QuizUrl="True_UofTer",
        UseStandardWelcomePage=True,
        WelcomeMessage="聪明的你，一看就是多大的！",
        UseStandardResultPage=True,
        CreatedTime=date(2016, 8, 2),
    )

    Quizstate.objects.create(
        Quiz=quiz,
        VisitorCount=0,
        CompletionCount=0,
        AvgCorrecteness=0.0,
        StdDev=0.0,
    )

    questions_data = [
        (
            "哪个图书馆的厕所味道最好？",
            [
                ("RB", True),
                ("kelly", False),
                ("SF", False),
                ("EJ.Pratt", False),
            ],
        ),
        (
            "在哪里最容易被黑哥哥嗯嗯嗯啊？",
            [
                ("Queen's Park", True),
                ("BA", False),
                ("Front Campus", False),
                ("Innis College", False),
            ],
        ),
        (
            "多大压力这么大，为什么没有人在RB自杀呢？",
            [
                ("因为窗户被封上了", True),
                ("因为大家都热爱生活", False),
                ("口胡，多大压力一点都不大", False),
                ("啊？竟然没有人自杀！", False),
            ],
        ),
        (
            "哪个社团是多大最好的社团！",
            [
                ("当然是UTADA！", False),
                ("那个据说管着多大大部分光棍的CSSU？", False),
                ("浪比CUA", False),
                ("学生会！", False),
            ],
        ),
    ]

    for q_text, answers in questions_data:
        q = Question.objects.create(Quiz=quiz, QuestionText=q_text)
        for a_text, is_correct in answers:
            Answer.objects.create(
                ParentQuestion=q,
                AnswerText=a_text,
                IsCorrectAnswer=is_correct,
            )


def unseed_aug01_content(apps, schema_editor):
    Quiz = apps.get_model("funnyquiz", "Quiz")
    Quiz.objects.filter(QuizUrl="True_UofTer").delete()


class Migration(migrations.Migration):

    dependencies = [
        ("funnyquiz", "0001_initial"),
    ]

    operations = [
        migrations.RunPython(seed_aug01_content, unseed_aug01_content),
    ]
